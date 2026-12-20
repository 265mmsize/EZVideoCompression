import { createContext } from 'react';

/** Common settings navigation without passing handlers through every player control. */
export const SettingsNavigationContext = createContext<() => void>(() => {});
