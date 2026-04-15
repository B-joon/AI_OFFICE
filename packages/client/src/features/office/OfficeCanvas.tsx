/**
 * OfficeCanvas — React wrapper for the PixiJS Application.
 * Manages lifecycle via useRef + useEffect, fully separated from React rendering.
 * ResizeObserver watches container → renderer resize.
 */

import { useRef, useEffect, useState, useCallback } from 'react';
import { Application } from 'pixi.js';
import { createSceneGraph, type SceneLayers } from './engine/SceneManager';
import { loadAllAssets } from './engine/AssetLoader';
import { buildOfficeScene } from './engine/TileMapBuilder';
import { OfficeBridge } from './engine/OfficeBridge';
import { TARGET_FPS, TEXTURE_GC_MAX_IDLE } from './engine/constants';
import type { OfficeLayout } from '@shared/types';

type CanvasStatus = 'loading' | 'ready' | 'error';

async function fetchLayout(): Promise<OfficeLayout> {
  const res = await fetch('/assets/office-layout.json');
  if (!res.ok) throw new Error('Failed to load office layout');
  return res.json();
}

export function OfficeCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const layersRef = useRef<SceneLayers | null>(null);
  const bridgeRef = useRef<OfficeBridge | null>(null);
  const [status, setStatus] = useState<CanvasStatus>('loading');
  const [loadProgress, setLoadProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');

  const handleProgress = useCallback((loaded: number, total: number) => {
    setLoadProgress(Math.round((loaded / total) * 100));
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let destroyed = false;
    let app: Application | null = null;
    let resizeObserver: ResizeObserver | null = null;

    async function init() {
      try {
        // Load layout data
        const layout = await fetchLayout();

        if (destroyed) return;

        // Create PixiJS Application
        app = new Application();
        await app.init({
          background: '#1a1a2e',
          resizeTo: container!,
          antialias: false,
          resolution: Math.min(window.devicePixelRatio, 2),
          autoDensity: true,
          preferWebGLVersion: 2,
        });

        if (destroyed) {
          app.destroy(true, { children: true, texture: true, textureSource: true });
          return;
        }

        // Configure ticker
        app.ticker.maxFPS = TARGET_FPS;

        // Configure texture GC
        app.renderer.textureGC.maxIdle = TEXTURE_GC_MAX_IDLE;

        // Add canvas to DOM
        container!.appendChild(app.canvas as HTMLCanvasElement);

        // Create scene graph
        const layers = createSceneGraph(app.stage);

        // Load assets
        const assets = await loadAllAssets(handleProgress);

        if (destroyed) {
          app.destroy(true, { children: true, texture: true, textureSource: true });
          return;
        }

        // Build office scene from layout
        buildOfficeScene(layers, layout, assets);

        // Store refs
        appRef.current = app;
        layersRef.current = layers;

        // Create and start OfficeBridge
        const bridge = new OfficeBridge(layers.character, assets.characters, layout);
        bridge.start();
        bridgeRef.current = bridge;

        // Game loop — y-coordinate dirty flag sorting + bridge tick
        let sortDirty = true;
        app.ticker.add((ticker) => {
          const dt = ticker.deltaTime / TARGET_FPS; // normalize to seconds
          bridge.tick(dt);

          if (sortDirty && layers.character.children.length > 0) {
            layers.character.sortChildren();
            sortDirty = false;
          }
        });

        // Mark character layer dirty when children change
        layers.character.on('childAdded', () => { sortDirty = true; });

        // ResizeObserver for responsive canvas
        resizeObserver = new ResizeObserver(() => {
          if (app && !destroyed) {
            app.resize();
          }
        });
        resizeObserver.observe(container!);

        setStatus('ready');
      } catch (err) {
        if (!destroyed) {
          console.error('OfficeCanvas init failed:', err);
          setErrorMessage(err instanceof Error ? err.message : 'Failed to initialize office');
          setStatus('error');
        }
      }
    }

    init();

    return () => {
      destroyed = true;

      // Cleanup ResizeObserver
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }

      // Stop OfficeBridge
      if (bridgeRef.current) {
        bridgeRef.current.stop();
        bridgeRef.current = null;
      }

      // Destroy PixiJS Application
      if (appRef.current) {
        appRef.current.destroy(true, { children: true, texture: true, textureSource: true });
        appRef.current = null;
      } else if (app) {
        app.destroy(true, { children: true, texture: true, textureSource: true });
      }
      layersRef.current = null;
    };
  }, [handleProgress]);

  if (status === 'error') {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[#1a1a2e] text-white">
        <p className="mb-2 text-lg">Failed to load office</p>
        <p className="text-sm text-gray-400">{errorMessage}</p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#1a1a2e]">
          <p className="mb-3 text-sm text-gray-400">Loading office assets...</p>
          <div className="h-1.5 w-48 overflow-hidden rounded-full bg-gray-700">
            <div
              className="h-full rounded-full bg-blue-500 transition-all duration-200"
              style={{ width: `${loadProgress}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-gray-500">{loadProgress}%</p>
        </div>
      )}
    </div>
  );
}
