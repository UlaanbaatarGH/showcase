import { createContext, useContext } from 'react';

// SC 261222-18 Switch view: App keeps the last view opened in this web
// session; the App banner's [switch-view] (ProjectHeaderLeft) reads it here
// so the three views don't have to thread it through.
export const ViewSwitchContext = createContext({ canSwitch: false, onSwitch: null });
export const useViewSwitch = () => useContext(ViewSwitchContext);
