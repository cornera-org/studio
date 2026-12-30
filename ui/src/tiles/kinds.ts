import type { ComponentType } from "react";
import type { IconName } from "../parts/icons.tsx";

export interface TileProps<S> {
  settings: S;
  /** Changes some of its settings, for good. */
  configure: (change: Partial<S>) => void;
}

/** A kind of tile. Everything that differs between kinds is in here. */
export interface TileKind<S> {
  icon: IconName;
  /** What a new one shows. */
  settings: S;
  View: ComponentType<TileProps<S>>;
  /** What can be changed about it, for the panel beside the layout. */
  Options?: ComponentType<TileProps<S>>;
  /** Behind its title. */
  Subtitle?: ComponentType<TileProps<S>>;
  /** Right-aligned inline actions in the header outside edit mode. */
  Actions?: ComponentType<TileProps<S>>;
  /** Hide the tile header outside edit mode. */
  headerless?: boolean;
  /** Tells apart the laps by colour in its title. */
  legend?: boolean;
  /** Channels that it needs, to have them ready, and whether over time. */
  needs?: (settings: S) => { channels: string[]; time?: boolean };
}

export function kind<S>(it: TileKind<S>): TileKind<S> {
  return it;
}
