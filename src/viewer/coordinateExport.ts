// SPDX-License-Identifier: MPL-2.0
import { Segmentation } from 'molstar/lib/mol-data/int.js';
import { CifWriter } from 'molstar/lib/mol-io/writer/cif.js';
import { encode_mmCIF_categories, type Structure, Unit } from 'molstar/lib/mol-model/structure.js';

import type { StructureExport } from './StructureViewer';
import { structureExportBlockName } from './structureExport';

// Mol* filters struct_asym by entity. This still includes the other copies
// of a homomer. Rebuild the table from the chains that actually have atoms.
function visibleChains(structure: Structure): [string, string][] {
  const chains = new Map<string, string>();
  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) throw new Error('Atomic coordinates are required');
    const { chainAtomSegments, chains: table } = unit.model.atomicHierarchy;
    const segments = Segmentation.transientSegments(chainAtomSegments, unit.elements);
    while (segments.hasNext) {
      const { index } = segments.move();
      const id = table.label_asym_id.value(index) + unit.conformation.operator.suffix;
      const entity = table.label_entity_id.value(index);
      if (chains.has(id) && chains.get(id) !== entity) {
        throw new Error('Inconsistent entity for exported chain');
      }
      chains.set(id, entity);
    }
  }
  return [...chains];
}

// A coordinate export is a view of one model. Assembly operations, structure
// connections, sequence schemes and annotations describe the source deposit.
// Even Mol*'s default set includes unfiltered categories, so use an allowlist.
export function exportCoordinates(
  structure: Structure,
  sourceFilename: string,
  modelAtomCount: number,
): StructureExport {
  if (structure.elementCount === 0 || structure.models.length !== 1) {
    throw new Error('Expected coordinates from a single model');
  }
  const filename = structure.elementCount < modelAtomCount
    ? sourceFilename.replace(/(?:-subset)?\.cif$/iu, '-subset.cif')
    : sourceFilename;
  const encoder = CifWriter.createEncoder();
  encoder.startDataBlock(structureExportBlockName(filename));
  const entities = structure.model.entities.data;
  const indices = structure.entityIndices;
  encoder.writeCategory({
    name: 'entity',
    instance: () => CifWriter.categoryInstance(
      CifWriter.fields()
        .str('id', i => entities.id.value(indices[i]!))
        .str('type', i => entities.type.value(indices[i]!))
        .getFields(),
      { rowCount: indices.length },
    ),
  });
  const chains = visibleChains(structure);
  encoder.writeCategory({
    name: 'struct_asym',
    instance: () => CifWriter.categoryInstance(
      CifWriter.fields()
        .str('id', i => chains[i]![0])
        .str('entity_id', i => chains[i]![1])
        .getFields(),
      { rowCount: chains.length },
    ),
  });
  encode_mmCIF_categories(encoder, structure, {
    includedCategoryNames: new Set(['chem_comp', 'chem_comp_bond', 'atom_site']),
  });
  const text = encoder.getData();
  if (typeof text !== 'string') throw new Error('Expected a text mmCIF export');
  return { filename, mimeType: 'chemical/x-cif', text };
}
