package tech.omnigestaopro.money

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * Lê notificações SOMENTE dos apps que o usuário escolheu e SOMENTE com a captura ligada.
 * A interpretação é local; o que não for movimentação financeira é descartado na hora.
 * Nada aqui movimenta dinheiro, abre app de banco ou pede senha.
 */
class NotificationCaptureService : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        val store = Store(this)
        if (!store.capturaLigada || !store.conectado) return
        if (n.packageName !in store.appsMonitorados) return
        if (n.isOngoing) return
        val extras = n.notification.extras ?: return
        val titulo = extras.getCharSequence(android.app.Notification.EXTRA_TITLE)?.toString()
        val texto = (extras.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(android.app.Notification.EXTRA_TEXT))?.toString()
        val rotulo = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(n.packageName, 0)).toString()
        } catch (_: PackageManager.NameNotFoundException) {
            null
        }
        val mov = NotificationParser.interpretar(n.packageName, rotulo, titulo, texto, n.postTime) ?: return
        if (store.fila.adicionar(mov)) Sincronizacao.agendarAgora(this)
    }

    companion object {
        fun acessoConcedido(ctx: Context): Boolean {
            val alvo = ComponentName(ctx, NotificationCaptureService::class.java).flattenToString()
            val lista = Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners") ?: return false
            return lista.split(":").any { it == alvo }
        }

        fun abrirConfiguracaoDoSistema(ctx: Context) {
            val i = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
        }
    }
}

/** Envia a fila ao servidor com rede disponível; reenvio é seguro (idempotente por chave). */
class SyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val store = Store(applicationContext)
        val token = store.token ?: return Result.success()
        val api = Api.de(applicationContext)
        // Confere a sessão também quando a fila está vazia: revogação remota desliga a captura.
        if (store.fila.tamanho() == 0) {
            return when (api.sessao(token)) {
                is Api.Resultado.Revogado -> { Avisos.revogado(applicationContext, store); Result.success() }
                is Api.Resultado.SemRede -> Result.retry()
                is Api.Resultado.Ok -> {
                    store.ultimaSincronizacao = System.currentTimeMillis()
                    store.ultimoErro = null
                    Result.success()
                }
                else -> Result.success()
            }
        }
        var novas = 0
        repeat(10) {
            val lote = store.fila.lote(50)
            if (lote.isEmpty()) return@repeat
            when (val r = api.enviarCapturas(token, lote)) {
                is Api.Resultado.Ok -> {
                    val resultados = r.corpo.optJSONArray("resultados")
                    // Tudo que o servidor respondeu (criada, já recebida ou recusada) sai da fila.
                    val tratadas = lote.map { it.getString("chave") }.toSet()
                    store.fila.remover(tratadas)
                    novas += r.corpo.optInt("criadas", 0)
                    store.ultimaSincronizacao = System.currentTimeMillis()
                    store.ultimoErro = if (resultados == null) "Resposta inesperada do servidor" else null
                }
                is Api.Resultado.Revogado -> {
                    Avisos.revogado(applicationContext, store)
                    return Result.success()
                }
                is Api.Resultado.SemRede -> return Result.retry()
                is Api.Resultado.Falha -> {
                    store.ultimoErro = r.mensagem
                    return if (r.status >= 500 || r.status == 429) Result.retry() else Result.failure()
                }
            }
        }
        if (novas > 0) Avisos.novasParaConfirmar(applicationContext, novas)
        return Result.success()
    }
}

/** Uma vez por dia, de manhã: avisa das contas atrasadas, de hoje e de amanhã. */
class LembreteWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        // O celular pode ter ficado desligado: de noite o aviso espera o dia seguinte.
        if (!Lembretes.horaBoa(Calendar.getInstance().get(Calendar.HOUR_OF_DAY))) return Result.success()
        val store = Store(applicationContext)
        val token = store.token ?: return Result.success()
        return when (val r = Api.de(applicationContext).lembretes(token)) {
            is Api.Resultado.Ok -> {
                r.corpo.optJSONObject("lembrete")?.let { Avisos.contasParaPagar(applicationContext, it.optString("titulo"), it.optString("texto")) }
                Result.success()
            }
            is Api.Resultado.Revogado -> { Avisos.revogado(applicationContext, store); Result.success() }
            is Api.Resultado.SemRede -> Result.retry()
            // Servidor sem o recurso (404) ou fora do ar: tenta no dia seguinte.
            is Api.Resultado.Falha -> Result.success()
        }
    }
}

object Lembretes {
    const val HORA = 9

    fun horaBoa(hora: Int) = hora in 7..21

    /** Quanto falta para as próximas 9 horas da manhã no relógio do celular. */
    fun esperaMs(agora: Calendar): Long {
        val alvo = (agora.clone() as Calendar).apply {
            set(Calendar.HOUR_OF_DAY, HORA); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            if (!after(agora)) add(Calendar.DAY_OF_MONTH, 1)
        }
        return alvo.timeInMillis - agora.timeInMillis
    }
}

object Sincronizacao {
    private val rede = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun agendarAgora(ctx: Context) {
        val req = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(rede)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(ctx).enqueueUniqueWork("gm-sync", ExistingWorkPolicy.APPEND_OR_REPLACE, req)
    }

    /** Verificação periódica (sessão + fila residual). 6 h é suficiente e economiza bateria. */
    fun agendarPeriodica(ctx: Context) {
        val req = PeriodicWorkRequestBuilder<SyncWorker>(6, TimeUnit.HOURS).setConstraints(rede).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("gm-sync-periodica", ExistingPeriodicWorkPolicy.KEEP, req)
        val lembrete = PeriodicWorkRequestBuilder<LembreteWorker>(24, TimeUnit.HOURS).setConstraints(rede)
            .setInitialDelay(Lembretes.esperaMs(Calendar.getInstance()), TimeUnit.MILLISECONDS).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("gm-lembretes", ExistingPeriodicWorkPolicy.KEEP, lembrete)
    }

    fun cancelarTudo(ctx: Context) {
        WorkManager.getInstance(ctx).cancelUniqueWork("gm-sync")
        WorkManager.getInstance(ctx).cancelUniqueWork("gm-sync-periodica")
        WorkManager.getInstance(ctx).cancelUniqueWork("gm-lembretes")
    }
}

object Avisos {
    private const val CANAL = "gm_confirmar"
    /** Canal próprio: a pessoa pode desligar só os lembretes nas configurações do Android. */
    private const val CANAL_CONTAS = "gm_contas"

    private fun canal(ctx: Context, id: String) {
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val nome = ctx.getString(if (id == CANAL_CONTAS) R.string.canal_contas else R.string.canal_avisos)
            nm.createNotificationChannel(NotificationChannel(id, nome, NotificationManager.IMPORTANCE_DEFAULT))
        }
    }

    fun podeNotificar(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun mostrar(ctx: Context, id: Int, titulo: String, texto: String, canal: String = CANAL, secao: String = "conexoes") {
        if (!podeNotificar(ctx)) return
        canal(ctx, canal)
        val abrir = PendingIntent.getActivity(
            ctx, id, Intent(ctx, MainActivity::class.java).putExtra(MainActivity.EXTRA_SECAO, secao)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        // Texto genérico de propósito: a tela de bloqueio não mostra valores nem nomes.
        val n = NotificationCompat.Builder(ctx, canal)
            .setSmallIcon(R.drawable.ic_carteira)
            .setColor(ContextCompat.getColor(ctx, R.color.gm_marca_icone))
            .setContentTitle(titulo)
            .setContentText(texto)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(abrir)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(ctx).notify(id, n)
        } catch (_: SecurityException) {
        }
    }

    fun novasParaConfirmar(ctx: Context, n: Int) =
        mostrar(ctx, 1, "Gestor Money", if (n == 1) "1 movimentação aguardando sua confirmação" else "$n movimentações aguardando sua confirmação")

    fun contasParaPagar(ctx: Context, titulo: String, texto: String) {
        if (titulo.isNotBlank()) mostrar(ctx, 3, titulo, texto, CANAL_CONTAS, "dividas")
    }

    fun revogado(ctx: Context, store: Store) {
        store.desconectar("Este celular foi desconectado no Gestor Money.")
        Sincronizacao.cancelarTudo(ctx)
        mostrar(ctx, 2, "Gestor Money", "Este celular foi desconectado. Os avisos do banco foram desligados.")
    }
}
