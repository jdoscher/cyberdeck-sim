// Colour themes: CSS variables for the UI plus colours for the 3D view and ASCII screens.
export const THEMES = {
  amber: { bg: '#0d0802', panel: '#140c03', fg: '#ffb000', dim: '#7a5200', accent: '#ffd27a', warn: '#ff4b3a', line: '#3d2a00', fill: '#3a2600', grid: '#2e2000' },
  green: { bg: '#020a04', panel: '#04120a', fg: '#33ff66', dim: '#1a7a33', accent: '#b6ffc8', warn: '#ff4040', line: '#0f3a1c', fill: '#0c3318', grid: '#0a2a12' },
  synthwave: { bg: '#0b0618', panel: '#120a26', fg: '#00e5ff', dim: '#6a2c91', accent: '#ff2bd6', warn: '#ffd400', line: '#2a1450', fill: '#221040', grid: '#2a1450' },
  ice: { bg: '#06121f', panel: '#0a1a2c', fg: '#cfe8ff', dim: '#36597a', accent: '#7fd1ff', warn: '#ff6b6b', line: '#16314d', fill: '#10263d', grid: '#12304c' },
};

export function applyTheme(name) {
  const t = THEMES[name] || THEMES.amber;
  const s = document.documentElement.style;
  for (const k of ['bg', 'panel', 'fg', 'dim', 'accent', 'warn', 'line']) s.setProperty(`--${k}`, t[k]);
  document.body.dataset.theme = name;
  return t;
}
