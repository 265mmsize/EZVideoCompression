import { createContext, useContext } from 'react';
export const ViewingFocusContext = createContext<{
  focused: boolean;
  setFocused: (value: boolean) => void;
}>({ focused: false, setFocused: () => {} });
export const useViewingFocus = () => useContext(ViewingFocusContext);
