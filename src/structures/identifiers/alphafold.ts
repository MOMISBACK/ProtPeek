// SPDX-License-Identifier: MPL-2.0
import { UniProtIdentifier } from './uniprot';

const ALPHAFOLD_PATTERN = /^AF-([A-Z0-9]+(?:-[0-9]+)?)-F([1-9][0-9]*)(?:-model_v([1-9][0-9]*)(?:\.(?:bcif|cif|pdb))?)?$/i;

export class AlphaFoldIdentifier {
  readonly type = 'alphafold';
  readonly accession: UniProtIdentifier;
  readonly fragment: number;
  readonly modelId: string;
  readonly version: number | undefined;
  readonly canonicalValue: string;

  private constructor(accession: UniProtIdentifier, fragment: number, version: number | undefined) {
    this.accession = accession;
    this.fragment = fragment;
    this.version = version;
    this.modelId = `AF-${accession.canonicalValue}-F${fragment}`;
    this.canonicalValue = version === undefined ? this.modelId : `${this.modelId}-model_v${version}`;
  }

  static parse(input: string): AlphaFoldIdentifier | null {
    const match = ALPHAFOLD_PATTERN.exec(input.trim());
    if (match === null) return null;

    const accessionValue = match[1];
    const fragmentValue = match[2];
    if (accessionValue === undefined || fragmentValue === undefined) return null;

    const accession = UniProtIdentifier.parse(accessionValue);
    const fragment = Number(fragmentValue);
    const version = match[3] === undefined ? undefined : Number(match[3]);

    if (
      accession === null ||
      !Number.isSafeInteger(fragment) ||
      fragment < 1 ||
      (version !== undefined && !Number.isSafeInteger(version))
    ) {
      return null;
    }

    return new AlphaFoldIdentifier(accession, fragment, version);
  }

  static from(input: string): AlphaFoldIdentifier {
    const identifier = AlphaFoldIdentifier.parse(input);

    if (identifier === null) {
      throw new TypeError(`Invalid AlphaFold identifier: ${input}`);
    }

    return identifier;
  }

  static isValid(input: string): boolean {
    return AlphaFoldIdentifier.parse(input) !== null;
  }

  get displayValue(): string {
    return this.canonicalValue;
  }

  toString(): string {
    return this.canonicalValue;
  }

  toJSON(): string {
    return this.canonicalValue;
  }
}

