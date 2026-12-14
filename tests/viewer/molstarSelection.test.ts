// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';

import { CIF } from 'molstar/lib/mol-io/reader/cif.js';
import {
  Structure,
  StructureElement,
  StructureProperties,
} from 'molstar/lib/mol-model/structure.js';
import { trajectoryFromMmCIF } from 'molstar/lib/mol-model-formats/structure/mmcif.js';
import 'molstar/lib/mol-script/runtime/query/compiler.js';
import { describe, expect, it } from 'vitest';

import type { ViewerSelection } from '../../src/viewer/StructureViewer';
import { extractMolstarMetadata } from '../../src/viewer/molstarMetadata';
import { schemaForSelection } from '../../src/viewer/molstarSelection';

async function fixtureSource(): Promise<string> {
  return readFile(new URL('../fixtures/minimal.cif', import.meta.url), 'utf8');
}

async function parseStructure(source: string): Promise<Structure> {
  const parsed = await CIF.parse(source).run();
  if (parsed.isError) throw new Error(parsed.toString());
  const block = parsed.result.blocks[0];
  if (block === undefined) throw new Error('Missing mmCIF block');
  const trajectory = await trajectoryFromMmCIF(block).run();
  return Structure.ofModel(trajectory.representative);
}

function selectedResidues(structure: Structure, selection: ViewerSelection): string[] {
  const loci = StructureElement.Schema.toLoci(
    structure,
    schemaForSelection(selection, structure),
  );
  const residues = new Set<string>();
  StructureElement.Loci.forEachLocation(loci, (location) => {
    const chain = StructureProperties.chain.auth_asym_id(location) ||
      StructureProperties.chain.label_asym_id(location);
    residues.add(
      `${chain}:${StructureProperties.residue.auth_seq_id(location)}` +
      StructureProperties.residue.pdbx_PDB_ins_code(location) +
      `:${StructureProperties.residue.label_comp_id(location)}`,
    );
  });
  return [...residues].sort();
}

async function crossedPolymerChains(): Promise<Structure> {
  const source = (await fixtureSource()).split('\n').flatMap((line) => {
    if (!line.startsWith('ATOM ')) return [line];
    const first = line.split(/\s+/u);
    const second = [...first];
    first[18] = 'B'; // label A, author B
    second[1] = String(Number(second[1]) + 6);
    second[6] = 'B'; // label B, author A
    return [first.join(' '), second.join(' ')];
  }).join('\n');
  // Relocate the original ligand to C so label B belongs to the second polymer.
  return parseStructure(source
    .replace('A 1\nB 2', 'A 1\nB 1\nC 2')
    .replace('ATP B 2', 'ATP C 2')
    .replace('101 ATP B P', '101 ATP C P'));
}

describe('Molstar selection schemas', () => {
  it('selects whole chains by author ID when author and label IDs cross', async () => {
    const structure = await crossedPolymerChains();
    expect(selectedResidues(structure, { chains: ['A'] })).toEqual([
      'A:5:ALA', 'A:6A:GLY',
    ]);
    expect(selectedResidues(structure, { chains: ['B'] })).toEqual([
      'B:5:ALA', 'B:6A:GLY',
    ]);
  });

  it('keeps residue selections on the requested author chain', async () => {
    const structure = await crossedPolymerChains();
    expect(selectedResidues(structure, {
      residues: [{ chainId: 'A', number: 5 }],
    })).toEqual(['A:5:ALA']);
    expect(selectedResidues(structure, {
      residues: [{ number: 5 }],
    })).toEqual(['A:5:ALA', 'B:5:ALA']);
  });

  it('distinguishes a plain residue from its insertion-coded neighbour', async () => {
    const source = (await fixtureSource()).replace(/\? 5 ALA/gu, '? 6 ALA');
    const structure = await parseStructure(source);
    expect(selectedResidues(structure, {
      residues: [{ chainId: 'A', number: 6 }],
    })).toEqual(['A:6:ALA']);
    expect(selectedResidues(structure, {
      residues: [{ chainId: 'A', number: 6, insertionCode: 'A' }],
    })).toEqual(['A:6A:GLY']);
    expect(selectedResidues(structure, { chains: ['A'] })).toEqual([
      'A:6:ALA', 'A:6A:GLY',
    ]);
  });

  it('uses label IDs only for chains whose author ID is missing', async () => {
    const source = (await fixtureSource()).split('\n').map((line) => {
      if (!line.startsWith('ATOM ')) return line;
      const fields = line.split(/\s+/u);
      fields[18] = '?';
      return fields.join(' ');
    }).join('\n');
    const structure = await parseStructure(source);
    const chain = extractMolstarMetadata(structure, {
      kind: 'local', name: 'missing-author.cif',
    }).chains[0];
    expect(chain?.authId).toBe('A');
    const loci = StructureElement.Schema.toLoci(
      structure,
      schemaForSelection({ chains: [chain!.authId] }, structure),
    );
    expect(StructureElement.Loci.size(loci)).toBe(5);
  });

  it('selects ligands on their author chain without matching crossed labels', async () => {
    const source = (await fixtureSource()).split('\n').flatMap((line) => {
      if (line.startsWith('ATOM ')) {
        const fields = line.split(/\s+/u);
        fields[6] = 'P';
        fields[18] = 'P';
        return [fields.join(' ')];
      }
      if (!line.startsWith('HETATM ')) return [line];
      const first = line.split(/\s+/u);
      const second = [...first];
      first[6] = 'A'; // label A, author B
      second[1] = '7';
      second[18] = 'A'; // label B, author A
      return [first.join(' '), second.join(' ')];
    }).join('\n').replace('A 1\nB 2', 'P 1\nA 2\nB 2');
    const structure = await parseStructure(source);
    expect(selectedResidues(structure, {
      ligands: [{ chainId: 'A', compId: 'atp' }],
    })).toEqual(['A:101:ATP']);
    expect(selectedResidues(structure, {
      ligands: [{ compId: 'ATP' }],
    })).toEqual(['A:101:ATP', 'B:101:ATP']);
  });

  it('does not broaden an unknown chain to the entire structure', async () => {
    const structure = await parseStructure(await fixtureSource());
    expect(selectedResidues(structure, { chains: ['missing'] })).toEqual([]);
    expect(selectedResidues(structure, {})).toEqual([]);
  });

  it('separates free alanine, protein alanine and water even at the same author number', async () => {
    const source = (await fixtureSource())
      .replace('2 non-polymer', '2 non-polymer\n3 water')
      .replace('A 1\nB 2', 'A 1\nB 2\nC 3')
      .replace('HETATM 6 P P . ATP B', 'HETATM 6 C CA . ALA B')
      .replace('101 ATP B P', '5 ALA A CA')
      + '\nHETATM 7 N N . ALA B 2 . ? 7.250 0.000 0.000 1.00 20.0 ? 5 ALA A N 1\n'
      + 'HETATM 8 O O . HOH C 3 . ? 9.000 0.000 0.000 1.00 20.0 ? 5 HOH A O 1\n';
    const structure = await parseStructure(source);
    const metadata = extractMolstarMetadata(structure, { kind: 'local', name: 'free-ala.cif' });
    expect(metadata.ligands.map(l => [l.compId, l.count])).toEqual([['ALA', 1]]);
    const labels = (selection: ViewerSelection) => {
      const result: string[] = [];
      const schema = schemaForSelection(selection, structure);
      const loci = StructureElement.Schema.toLoci(structure, schema);
      StructureElement.Loci.forEachLocation(loci, loc => {
        result.push(StructureProperties.chain.label_asym_id(loc));
      });
      return result;
    };
    expect(labels({ ligands: [{ compId: 'ALA' }] })).toEqual(['B', 'B']);
    expect(labels({ ligands: [{ compId: 'HOH' }] })).toEqual([]);
    expect(labels({ ligands: [{ compId: 'GLY' }] })).toEqual([]);
    expect(labels({ residues: [{ number: 5 }] })).toEqual(['A', 'A', 'A']);
    expect(labels({ residues: [{ chainId: 'A', number: 5 }] })).toEqual(['A', 'A', 'A']);
    expect(labels({ chains: ['A'] })).toEqual(['A', 'A', 'A', 'A', 'A']);
  });

  it('keeps ligand instances distinct by label chain and case-sensitive insertion code', async () => {
    const source = (await fixtureSource())
      .replace('A 1\nB 2', 'A 1\nB 2\nC 2')
      .replace('101 ATP B P', '101 ATP A P')
      + '\nHETATM 7 P P . ATP C 2 . ? 8.000 0.000 0.000 1.00 20.0 ? 101 ATP A P 1\n'
      + 'HETATM 8 P P . ATP C 2 . a 9.000 0.000 0.000 1.00 20.0 ? 101 ATP A P 1\n';
    const structure = await parseStructure(source);
    const metadata = extractMolstarMetadata(structure, { kind: 'local', name: 'bound-atp.cif' });
    expect(metadata.ligands).toMatchObject([{ compId: 'ATP', count: 3 }]);
    const pick = { compId: 'ATP', chainId: 'A', labelId: 'C', number: 101 };
    const ids = (ligand: NonNullable<ViewerSelection['ligands']>[number]) => {
      const atomIds: number[] = [];
      const schema = schemaForSelection({ ligands: [ligand] }, structure);
      StructureElement.Loci.forEachLocation(StructureElement.Schema.toLoci(structure, schema),
        loc => { atomIds.push(StructureProperties.atom.id(loc)); });
      return atomIds.sort();
    };
    expect(ids({ compId: 'ATP' })).toEqual([6, 7, 8]);
    expect(ids(pick)).toEqual([7]);
    expect(ids({ ...pick, insertionCode: 'a' })).toEqual([8]);
    expect(ids({ ...pick, insertionCode: 'A' })).toEqual([]);
    expect(ids({ ...pick, labelId: 'B' })).toEqual([6]);
    expect(ids({ ...pick, chainId: 'C' })).toEqual([]);
    expect(ids({ ...pick, number: 100 })).toEqual([]);
  });

  it('restricts a 3D polymer pick to its label even for duplicate author IDs', async () => {
    const input = (await fixtureSource()).replace('A 1\nB 2', 'A 1\nD 1\nB 2')
      .replace('HETATM 6', 'ATOM 7 C CA . ALA D 1 1 ? 8.000 0.000 0.000 1.00 10.0 ? 5 ALA A CA 1\nHETATM 6');
    const structure = await parseStructure(input);
    for (const [labelId, size] of [['A', 5], ['D', 1]] as const) {
      const byChain = schemaForSelection({ chains: [{ authId: 'A', labelId }] }, structure);
      expect(StructureElement.Loci.size(StructureElement.Schema.toLoci(structure, byChain))).toBe(size);
    }
    const schema = schemaForSelection({
      residues: [{ chainId: 'A', labelId: 'D', number: 5 }],
    }, structure);
    const loci = StructureElement.Schema.toLoci(structure, schema);
    expect(StructureElement.Loci.size(loci)).toBe(1);
    StructureElement.Loci.forEachLocation(loci, loc => {
      expect(StructureProperties.chain.label_asym_id(loc)).toBe('D');
    });
  });
});
