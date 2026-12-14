// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CIF, type CifBlock } from 'molstar/lib/mol-io/reader/cif.js';
import { Structure, StructureElement } from 'molstar/lib/mol-model/structure.js';
import { trajectoryFromMmCIF } from 'molstar/lib/mol-model-formats/structure/mmcif.js';
import 'molstar/lib/mol-script/runtime/query/compiler.js';
import { describe, expect, it } from 'vitest';

import { exportCoordinates } from '../../src/viewer/coordinateExport';
import { extractMolstarMetadata } from '../../src/viewer/molstarMetadata';
import { schemaForSelection } from '../../src/viewer/molstarSelection';
import type { ViewerSelection } from '../../src/viewer/StructureViewer';

async function parse(text: string): Promise<CifBlock> {
  const result = await CIF.parse(text).run();
  if (result.isError) throw new Error(result.toString());
  return result.result.blocks[0]!;
}

async function model(block: CifBlock): Promise<Structure> {
  return Structure.ofModel((await trajectoryFromMmCIF(block).run()).representative);
}

function values(block: CifBlock, category: string, field: string) {
  return block.categories[category]!.getField(field)!.toStringArray();
}

async function checkExport(structure: Structure, selection: ViewerSelection, count: number) {
  const subset = StructureElement.Loci.toStructure(StructureElement.Schema.toLoci(
    structure, schemaForSelection(selection, structure),
  ));
  const exported = exportCoordinates(subset, 'input.cif', structure.elementCount);
  expect(exported.filename).toBe('input-subset.cif');
  const block = await parse(exported.text);
  const chains = values(block, 'struct_asym', 'id');
  const entities = values(block, 'struct_asym', 'entity_id');
  const mapping = new Map(chains.map((chain, index) => [chain, entities[index]]));
  expect(mapping.size).toBe(chains.length);
  const atoms = values(block, 'atom_site', 'label_asym_id');
  expect(atoms).toHaveLength(count);
  expect(new Set(atoms)).toEqual(new Set(chains));
  expect(atoms.map(chain => mapping.get(chain))).toEqual(values(block, 'atom_site', 'label_entity_id'));
  expect(new Set(entities)).toEqual(new Set(values(block, 'entity', 'id')));
  expect(block.categoryNames).not.toContain('pdbx_struct_assembly_gen');
  expect((await model(block)).elementCount).toBe(count);
  return block;
}

const fixture = await readFile(new URL('../fixtures/minimal.cif', import.meta.url), 'utf8');
const withAssembly = fixture
  .replace('A 1\nB 2', 'A 1\nB 2\nC 1')
  .replace('HETATM 6', 'ATOM 7 N N . ALA C 1 1 ? 8 8 8 1 10 ? 5 ALA c N 1\nHETATM 6') + `
_struct.title 'Hidden title'
_pdbx_struct_assembly.id 1
_pdbx_struct_assembly_gen.assembly_id 1
_pdbx_struct_assembly_gen.asym_id_list 'A,B,C'
_struct_conn.id old-contact
_pdbx_nonpoly_scheme.asym_id B
`;

describe('visible coordinate export', () => {
  it('excludes other copies of the same entity and source-only annotations', async () => {
    const structure = await model(await parse(withAssembly));
    const block = await checkExport(structure, { chains: ['A'] }, 5);
    expect(values(block, 'struct_asym', 'id')).toEqual(['A']);
    for (const name of ['struct', 'struct_conn', 'pdbx_nonpoly_scheme', 'pdbx_struct_assembly']) {
      expect(block.categoryNames).not.toContain(name);
    }
    expect(new Set(values(block, 'chem_comp', 'id'))).toEqual(new Set(['ALA', 'GLY']));
    expect(values(block, 'atom_site', 'pdbx_PDB_ins_code').at(-1)).toBe('A');
  });

  it('restores different observed positions in two copies of one entity', async () => {
    const structure = await model(await parse(withAssembly));
    const block = await checkExport(structure, { residues: [
      { chainId: 'A', number: 6, insertionCode: 'A' }, { chainId: 'c', number: 5 },
    ] }, 3);
    const info = extractMolstarMetadata(await model(block), { kind: 'local', name: 'test.cif' });
    expect(info.chains.map(chain => chain.residues.filter(r => r.isObserved)
      .map(r => [r.chainId, r.authNumber, r.code]))).toEqual([[['A', 6, 'G']], [['c', 5, 'A']]]);
  });

  it('retains the ligand but drops unrelated chains and polymer sequence', async () => {
    const structure = await model(await parse(withAssembly));
    const block = await checkExport(structure, { ligands: [{ compId: 'ATP' }] }, 1);
    expect(values(block, 'struct_asym', 'id')).toEqual(['B']);
    expect(values(block, 'entity', 'type')).toEqual(['non-polymer']);
    expect(block.categoryNames).not.toContain('entity_poly_seq');
    expect(values(block, 'atom_site', 'auth_seq_id')).toEqual(['101']);
  });

  it('retains the model filename and never writes an empty selection', async () => {
    const structure = await model(await parse(fixture));
    const exported = exportCoordinates(structure, 'test.cif', structure.elementCount);
    expect(exported.filename).toBe('test.cif');
    expect((await model(await parse(exported.text))).elementCount).toBe(6);
    expect(() => exportCoordinates(Structure.Empty, 'test.cif', 6)).toThrow();
  });
});

// Run the four full PDB deposits when available. The synthetic regressions
// above always exercise the production path, including offline in CI.
const directory = process.env.PROTPEEK_CIF_DIR;
if (directory) {
  const load = async (id: string) =>
    model(await parse(await readFile(join(directory, id + '.cif'), 'utf8')));
  describe('PDB reference exports', () => {
    it.each([['6CSE', 6], ['5X2N', 24]] as const)('%s contains only free alanine', async (id, count) => {
      const block = await checkExport(await load(id), { ligands: [{ compId: 'ALA' }] }, count);
      expect(new Set(values(block, 'atom_site', 'group_PDB'))).toEqual(new Set(['HETATM']));
      expect(new Set(values(block, 'atom_site', 'label_comp_id'))).toEqual(new Set(['ALA']));
      expect(new Set(values(block, 'entity', 'type'))).toEqual(new Set(['non-polymer']));
    }, 20_000);

    it('7YWY preserves both CnoX copies and their different alpha carbon positions', async () => {
      const structure = await load('7YWY');
      for (const [chainId, label, coords] of [
        ['a', 'A', [104.112, 161.070, 256.995]], ['A', 'C', [120.690, 118.275, 256.991]],
      ] as const) {
        const block = await checkExport(structure, { residues: [{ chainId, number: 197 }] }, 5);
        const ca = values(block, 'atom_site', 'label_atom_id').indexOf('CA');
        expect(values(block, 'atom_site', 'auth_asym_id')[ca]).toBe(chainId);
        expect(values(block, 'atom_site', 'label_asym_id')[ca]).toBe(label);
        expect(['x', 'y', 'z'].map(axis => Number(values(block, 'atom_site', 'Cartn_' + axis)[ca]))).toEqual(coords);
      }
    }, 20_000);

    it('1AON reopens asymmetric selections in both GroEL chains', async () => {
      const block = await checkExport(await load('1AON'), { residues: [
        { chainId: 'A', number: 525 }, { chainId: 'B', number: 523 },
      ] }, 15);
      const info = extractMolstarMetadata(await model(block), { kind: 'local', name: 'test.cif' });
      expect(info.chains.map(chain => chain.residues.filter(r => r.isObserved)
        .map(r => [r.chainId, r.authNumber]))).toEqual([[['A', 525]], [['B', 523]]]);
    }, 20_000);

    it('1AON A:525 exports only the observed proline', async () => {
      const block = await checkExport(await load('1AON'), { residues: [{ chainId: 'A', number: 525 }] }, 7);
      expect(new Set(values(block, 'atom_site', 'label_comp_id'))).toEqual(new Set(['PRO']));
    }, 20_000);
  });
}
