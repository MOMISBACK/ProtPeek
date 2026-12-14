// SPDX-License-Identifier: MPL-2.0
import type { ChainTarget } from '../structures/chainTarget';
import type {
  LoadedStructureData,
  SelectedResidue,
  ViewerLoadResult,
} from '../structures/types';

export type StructureRepresentation = 'cartoon' | 'surface';

export type SelectionRepresentation =
  | 'highlight'
  | 'sticks'
  | 'ball-and-stick';

export type StructureColorMode = 'chain' | 'uniform' | 'residue-type';

export type ViewerBackground = 'white' | 'black';

export interface ResidueTarget {
  chainId?: string;
  labelId?: string;
  insertionCode?: string;
  number: number;
}

export interface LigandTarget {
  /** A component chip selects all its ligand copies. A 3D pick identifies one. */
  compId: string;
  chainId?: string;
  labelId?: string;
  number?: number;
  insertionCode?: string;
}

export interface ViewerSelection {
  chains?: ChainTarget[];
  ligands?: LigandTarget[];
  residues?: ResidueTarget[];
}

export interface ViewerEvents {
  onContextLost?(): void;
  onContextRestored?(): void;
  onHover?(residue: SelectedResidue | null): void;
  onSelection?(residue: SelectedResidue | null): void;
}

export interface StructureExport {
  filename: string;
  mimeType: 'chemical/x-cif';
  text: string;
}

export interface StructureImageExport {
  dataUrl: string;
  filename: string;
  mimeType: 'image/png';
}

export interface StructureViewer {
  cancelCurrentTask(): void;
  clear(): Promise<void>;
  colorSelection(color: number | null): Promise<void>;
  dispose(): void;
  exportCurrentImage(): Promise<StructureImageExport>;
  exportCurrentStructure(): StructureExport;
  focusChain(chainId: string): void;
  focusSelection(): void;
  isolate(selection: ViewerSelection): Promise<void>;
  load(data: LoadedStructureData): Promise<ViewerLoadResult>;
  resetCamera(): void;
  resize(): void;
  select(selection: ViewerSelection): void;
  setChainVisible(chainId: ChainTarget, visible: boolean): Promise<void>;
  setColorMode(mode: StructureColorMode): Promise<void>;
  setRepresentation(representation: StructureRepresentation): Promise<void>;
  setSelectionRepresentation(
    representation: SelectionRepresentation,
  ): Promise<void>;
  setBackground(background: ViewerBackground): void;
  setAutoRotate(enabled: boolean): void;
  showAll(): Promise<void>;
}
