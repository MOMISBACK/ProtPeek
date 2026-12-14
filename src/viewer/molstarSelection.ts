// SPDX-License-Identifier: MPL-2.0
import type {
  Structure,
  StructureElement,
} from 'molstar/lib/mol-model/structure.js';

import type { ChainIndex } from 'molstar/lib/mol-model/structure/model/indexing.js';
import { modelLigands } from './molstarMetadata';
import type { ViewerSelection } from './StructureViewer';

/** An author chain can contain a polymer, solvent and multiple bound ligands. */
function polymerSchemas(structure: Structure): Map<string, StructureElement.SchemaItem[]> {
  const chains = new Map<string, StructureElement.SchemaItem[]>();
  for (const model of structure.models) {
    const hierarchy = model.atomicHierarchy;
    for (let index = 0; index < hierarchy.chains._rowCount; index += 1) {
      const entity = hierarchy.index.getEntityFromChain(index as ChainIndex);
      if (entity < 0 || model.entities.data.type.value(entity) !== 'polymer') continue;
      const authId = hierarchy.chains.auth_asym_id.value(index);
      const labelId = hierarchy.chains.label_asym_id.value(index);
      const chainId = !authId || authId === '?' || authId === '.' ? labelId : authId;
      const matches = chains.get(chainId) ?? [];
      matches.push({
        auth_asym_id: authId,
        label_asym_id: labelId,
        label_entity_id: hierarchy.chains.label_entity_id.value(index),
      });
      chains.set(chainId, matches);
    }
  }
  return chains;
}

export function schemaForSelection(
  selection: ViewerSelection,
  structure: Structure,
): StructureElement.Schema {
  const items: StructureElement.SchemaItem[] = [];
  if (selection.chains?.length || selection.residues?.length) {
    const chains = polymerSchemas(structure);
    for (const target of selection.chains ?? []) {
      const byAuthor = typeof target === 'string';
      const matches = chains.get(byAuthor ? target : target.authId) ?? [];
      for (const chain of matches) {
        if (byAuthor || chain.label_asym_id === target.labelId) items.push(chain);
      }
    }
    for (const residue of selection.residues ?? []) {
      const matches = residue.chainId === undefined
        ? [...chains.values()].flat()
        : chains.get(residue.chainId) ?? [];
      for (const chain of matches) {
        if (residue.labelId !== undefined && residue.labelId !== chain.label_asym_id) continue;
        items.push({
          ...chain,
          auth_seq_id: residue.number,
          pdbx_PDB_ins_code: residue.insertionCode ?? '',
        });
      }
    }
  }

  for (const target of selection.ligands ?? []) {
    const compId = target.compId.toUpperCase();
    for (const model of structure.models) {
      for (const ligand of modelLigands(model)) {
        if (ligand.compId.toUpperCase() !== compId) continue;
        if (target.chainId !== undefined && target.chainId !== ligand.chainId) continue;
        if (target.labelId !== undefined && target.labelId !== ligand.labelId) continue;
        if (target.number !== undefined && target.number !== ligand.number) continue;
        if ((target.number !== undefined || target.insertionCode !== undefined) &&
          (target.insertionCode ?? '') !== ligand.insertionCode) continue;
        items.push({
          label_entity_id: ligand.entityId,
          auth_asym_id: ligand.authId,
          label_asym_id: ligand.labelId,
          label_comp_id: ligand.compId,
          auth_seq_id: ligand.number,
          pdbx_PDB_ins_code: ligand.insertionCode,
        });
      }
    }
  }
  return { items };
}
