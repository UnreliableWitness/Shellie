import { useEffect, useRef, useState } from 'react';
import { currentColorScheme, useColorScheme } from '../../colorScheme';
import type { SceneHandlers, SceneTheme, SceneView } from './sceneTypes';
import { SystemFlat } from './SystemFlat';
import type { SystemScene } from './SystemScene';

export type SceneModule = { SystemScene: typeof SystemScene };
const loadSystemScene = (): Promise<SceneModule> => import('./SystemScene');

const reducedMotion = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The app's colours as the scene needs them, read where the map stands. */
function sceneTheme(el: Element | null): SceneTheme {
  const css = el ? getComputedStyle(el) : null;
  const v = (name: string, fallback: string) =>
    css?.getPropertyValue(name).trim() || fallback;
  const light = currentColorScheme() === 'light';
  return {
    light,
    background: v('--system-bg', light ? '#faf9f8' : '#201f1e'),
    card: v('--system-card', light ? '#ffffff' : '#2b2a28'),
    text: v('--system-text', light ? '#201f1e' : '#f1f0ee'),
    muted: v('--system-muted', light ? '#77756f' : '#77756f'),
    line: v('--system-line', light ? '#605e5a' : '#a3a19c'),
    accent: v('--system-accent', light ? '#0b6fd1' : '#4aa3e8'),
  };
}

/**
 * The map of one level: in three dimensions when the computer can, flat when it cannot (no WebGL, a lost context,
 * a scene that does not load). Both get the same view and tell the same things back.
 */
export function SystemMapView({
  view,
  handlers,
  loadScene = loadSystemScene,
}: {
  view: SceneView;
  handlers: Pick<SceneHandlers, 'onPick' | 'onOpen'>;
  /** The scene's module; a test gives a scene that draws nothing. */
  loadScene?: () => Promise<SceneModule>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<SystemScene | null>(null);
  const [flat, setFlat] = useState(false);
  const latest = useRef(handlers);
  latest.current = handlers;
  const scheme = useColorScheme();

  useEffect(() => {
    let gone = false;
    let made: SystemScene | null = null;
    loadScene().then(
      ({ SystemScene: Scene }) => {
        if (gone || !host.current) return;
        try {
          made = new Scene(
            host.current,
            {
              onPick: (p) => latest.current.onPick(p),
              onOpen: (id) => latest.current.onOpen(id),
              onLost: () => setFlat(true),
            },
            { reducedMotion: reducedMotion(), theme: sceneTheme(host.current) },
          );
          setScene(made);
        } catch {
          setFlat(true);
        }
      },
      () => setFlat(true),
    );
    return () => {
      gone = true;
      made?.dispose();
    };
  }, [loadScene]);
  useEffect(() => {
    if (flat && scene) {
      scene.dispose();
      setScene(null);
    }
  }, [flat, scene]);
  useEffect(() => scene?.setView(view), [scene, view]);
  useEffect(() => scene?.setTheme(sceneTheme(host.current)), [scene, scheme]);

  if (flat) return <SystemFlat view={view} handlers={handlers} />;
  return <div ref={host} className="system-scene" />;
}
