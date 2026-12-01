"use client"

import { useEffect, useRef, useState } from "react"
import { MAX_ANEXO_CONVERSA } from "@/lib/gestor-money/conversation"

type TipoCaptura = "audio" | "documento"
type Estado = "permissao" | "gravando" | "camera" | "finalizando" | null
type Captura = {
  stream?: MediaStream
  recorder?: MediaRecorder
  timer?: number
}

function liberar(captura: Captura | null) {
  if (!captura) return
  window.clearTimeout(captura.timer)
  if (captura.recorder) {
    captura.recorder.onstop = null
    captura.recorder.ondataavailable = null
    captura.recorder.onerror = null
    if (captura.recorder.state !== "inactive") captura.recorder.stop()
  }
  captura.stream?.getTracks().forEach(track => track.stop())
}

export function useMediaCapture(
  onFile: (tipo: TipoCaptura, arquivo: File) => void,
  onError: (mensagem: string) => void
) {
  const [estado, setEstado] = useState<Estado>(null)
  const ativa = useRef<Captura | null>(null)

  useEffect(() => () => {
    liberar(ativa.current)
    ativa.current = null
  }, [])

  function cancelar() {
    liberar(ativa.current)
    ativa.current = null
    setEstado(null)
  }

  function concluirAudio() {
    if (ativa.current?.recorder?.state === "recording") {
      setEstado("finalizando")
      ativa.current.recorder.stop()
    }
  }

  async function iniciar(tipo: TipoCaptura) {
    if (ativa.current) return
    if (!navigator.mediaDevices?.getUserMedia || (tipo === "audio" && typeof MediaRecorder === "undefined")) {
      onError("A captura está indisponível neste dispositivo. Você pode anexar um arquivo.")
      return
    }
    const captura: Captura = {}
    ativa.current = captura
    setEstado("permissao")
    try {
      const stream = await navigator.mediaDevices.getUserMedia(tipo === "audio"
        ? { audio: true }
        : { video: { facingMode: { ideal: "environment" } }, audio: false })
      if (ativa.current !== captura) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      captura.stream = stream
      if (tipo === "documento") {
        setEstado("camera")
        return
      }

      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
        .find(mime => MediaRecorder.isTypeSupported(mime))
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      captura.recorder = recorder
      const partes: Blob[] = []
      let bytes = 0
      recorder.ondataavailable = ({ data }) => {
        bytes += data.size
        if (bytes > MAX_ANEXO_CONVERSA) {
          cancelar()
          onError("A gravação excedeu 4 MB. Grave um trecho menor ou anexe outro arquivo.")
          return
        }
        if (data.size) partes.push(data)
      }
      recorder.onerror = () => {
        cancelar()
        onError("Não foi possível concluir a gravação. Tente anexar um áudio.")
      }
      recorder.onstop = () => {
        if (ativa.current !== captura) return
        const mime = (recorder.mimeType || partes[0]?.type || "audio/webm").split(";")[0]
        const extensao = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"
        cancelar()
        if (bytes) onFile("audio", new File(partes, `gravacao.${extensao}`, { type: mime }))
        else onError("Nenhum áudio foi capturado. Grave novamente ou anexe um arquivo.")
      }
      recorder.start(300)
      setEstado("gravando")
      captura.timer = window.setTimeout(concluirAudio, 90_000)
    } catch (error) {
      if (ativa.current !== captura) return
      cancelar()
      const negada = error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name)
      onError(negada
        ? "Permissão de captura negada. Você pode anexar um arquivo."
        : "Não foi possível abrir o dispositivo. Você pode anexar um arquivo.")
    }
  }

  function conectarCamera(video: HTMLVideoElement | null) {
    if (video) video.srcObject = ativa.current?.stream ?? null
  }

  function fotografar(video: HTMLVideoElement | null) {
    const captura = ativa.current
    if (!captura?.stream || !video?.videoWidth || !video.videoHeight) {
      onError("Aguarde a imagem da câmera e tente novamente.")
      return
    }
    const canvas = document.createElement("canvas")
    const escala = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.round(video.videoWidth * escala)
    canvas.height = Math.round(video.videoHeight * escala)
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      onError("A câmera não conseguiu capturar a imagem. Você pode anexar um arquivo.")
      cancelar()
      return
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    setEstado("finalizando")
    canvas.toBlob(blob => {
      canvas.width = 0
      canvas.height = 0
      if (ativa.current !== captura) return
      cancelar()
      if (blob) onFile("documento", new File([blob], "comprovante.jpg", { type: "image/jpeg" }))
      else onError("Não foi possível fotografar. Você pode anexar um arquivo.")
    }, "image/jpeg", 0.9)
  }

  return { estado, iniciar, cancelar, concluirAudio, conectarCamera, fotografar }
}
