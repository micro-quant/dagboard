import { useUserSettings } from '../hooks/useUserSettings.ts';
import type { Theme } from './appearance-choices.ts';

/** The theme the user's settings pick, the system's where they pick none. */
export function useTheme(): Theme {
  const { data: colorScheme } = useUserSettings((s) => s.colorScheme);
  return colorScheme ?? 'system';
}
