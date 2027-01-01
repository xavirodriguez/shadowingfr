import { useCallback, useEffect, useState } from 'react';
import {
  applyThemeClass,
  readStoredTheme,
  resolveInitialTheme,
  storeTheme,
  watchSystemTheme,
  type Theme,
} from './theme.ts';

export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(() => resolveInitialTheme());

  useEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  useEffect(
    () =>
      watchSystemTheme((systemTheme) => {
        if (readStoredTheme() === null) setTheme(systemTheme);
      }),
    [],
  );

  const toggleTheme = useCallback(() => {
    setTheme((previous) => {
      const next: Theme = previous === 'dark' ? 'light' : 'dark';
      storeTheme(next);
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}
