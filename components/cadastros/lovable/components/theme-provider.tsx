import type { ReactNode } from "react";
import { useTheme as useTemaDoSistema } from "@/components/theme/ThemeProvider";

/**
 * O tema é do sistema (`StudioThemeProvider`): quem aplica a classe no `<html>` e grava a escolha é só ele.
 * Antes este provider repetia esse trabalho sem conhecer o modo `black`: no tema Black (o padrão),
 * Cadastros e o Estoque do cliente trocavam a classe `black-edition` por `black` e abriam brancos.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export const useTheme = useTemaDoSistema;
