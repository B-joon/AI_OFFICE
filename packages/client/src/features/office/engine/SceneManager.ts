/**
 * Scene graph manager — creates 6-layer PixiJS container hierarchy.
 * Stage → FloorLayer → WallLayer → FurnitureLayer → CharacterLayer → EffectLayer → UILayer
 */

import { Container } from 'pixi.js';
import { SceneLayer } from './constants';

export interface SceneLayers {
  floor: Container;
  wall: Container;
  furniture: Container;
  character: Container;
  effect: Container;
  ui: Container;
}

/**
 * Create the 6-layer scene graph and add all layers to the stage.
 * Each layer has a fixed zIndex matching its SceneLayer enum value.
 */
export function createSceneGraph(stage: Container): SceneLayers {
  stage.sortableChildren = true;

  const floor = new Container();
  floor.label = 'FloorLayer';
  floor.zIndex = SceneLayer.FLOOR;

  const wall = new Container();
  wall.label = 'WallLayer';
  wall.zIndex = SceneLayer.WALL;

  const furniture = new Container();
  furniture.label = 'FurnitureLayer';
  furniture.zIndex = SceneLayer.FURNITURE;

  const character = new Container();
  character.label = 'CharacterLayer';
  character.zIndex = SceneLayer.CHARACTER;
  character.sortableChildren = true; // y-sort characters

  const effect = new Container();
  effect.label = 'EffectLayer';
  effect.zIndex = SceneLayer.EFFECT;

  const ui = new Container();
  ui.label = 'UILayer';
  ui.zIndex = SceneLayer.UI;

  stage.addChild(floor, wall, furniture, character, effect, ui);

  return { floor, wall, furniture, character, effect, ui };
}
