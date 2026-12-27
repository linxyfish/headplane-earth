export function sshAsset(path: string) {
  const version = __SSH_ASSETS__[path];
  return path + (version ? "?v=" + version : "");
}

export const terminalFonts = [
  {
    file: "fonts/JetBrainsMonoNLNerdFontMono-Regular.ttf",
    name: "JetBrains Mono Nerd Font",
  },
  {
    file: "fonts/JetBrainsMonoNLNerdFontMono-Bold.ttf",
    name: "JetBrains Mono Nerd Font Bold",
    weight: 700,
  },
  {
    file: "fonts/JetBrainsMonoNLNerdFontMono-Italic.ttf",
    name: "JetBrains Mono Nerd Font Italic",
    style: "italic" as const,
  },
  {
    file: "fonts/JetBrainsMonoNLNerdFontMono-BoldItalic.ttf",
    name: "JetBrains Mono Nerd Font Bold Italic",
    weight: 700,
    style: "italic" as const,
  },
  {
    file: "fonts/SymbolsNerdFontMono-Regular.ttf",
    name: "Symbols Nerd Font",
  },
];
