import React, { useMemo, useState } from 'react';
import { ScrollDockContext, type DockAction, type DockAnnotations } from './scrollDockContext';

export const ScrollDockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [annotations, setAnnotations] = useState<DockAnnotations | null>(null);
  const [action, setAction] = useState<DockAction | null>(null);
  // setAction от useState стабилен, поэтому значение меняется только вместе
  // с самим действием — потребители не перерисовываются на каждый рендер
  // провайдера.
  const value = useMemo(
    () => ({ action, setAction, annotations, setAnnotations }),
    [action, annotations],
  );
  return <ScrollDockContext.Provider value={value}>{children}</ScrollDockContext.Provider>;
};
