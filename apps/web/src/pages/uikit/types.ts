import type { ComponentType } from "react";

export type KitItem = {
  id: string;
  name: string;
  Component: ComponentType;
};

export type KitGroup = { title: string; items: KitItem[] };
