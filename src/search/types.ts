// SPDX-License-Identifier: MPL-2.0
export interface Organism {
  name: string;
  taxonomyId?: number;
}

export interface ProteinResult {
  kind: 'protein';
  id: string;
  accession: string;
  title: string;
  gene?: string;
  organism: Organism;
  reviewed: boolean;
  sequenceLength?: number;
  url: string;
}

export interface ArticleResult {
  kind: 'article';
  id: string;
  title: string;
  doi?: string;
  pmid?: string;
  year?: string;
  authors?: string;
  url: string;
}

export interface StructureResult {
  kind: 'structure';
  id: string;
  /** An identifier accepted by the existing structure loaders. */
  identifier: string;
  title: string;
  source: 'pdb' | 'alphafold';
  organisms: Organism[];
  method?: string;
  resolution?: number;
  proteinAccession?: string;
  url: string;
}

export type SearchSource = 'uniprot' | 'rcsb' | 'alphafold' | 'europepmc' | 'input';

export interface SearchIssue {
  source: SearchSource;
  message: string;
  severity: 'error' | 'warning';
}

export interface SearchResponse {
  query: string;
  proteins: ProteinResult[];
  articles: ArticleResult[];
  structures: StructureResult[];
  issues: SearchIssue[];
  /** More results may exist; UniProt-only searches expose nextCursor. */
  hasMore: boolean;
  /** Opaque next-page token for searchProteins; never a fetch URL. */
  nextCursor?: string;
  /** UniProt's reported total, when the response exposes it. */
  totalProteins?: number;
  state: 'complete' | 'partial' | 'unavailable';
}

export interface SearchOptions {
  signal?: AbortSignal;
  /** UniProt scientific/common organism name, or an exact NCBI taxonomy ID. */
  organism?: string;
  /** Per-source first-page size; bounded to 1–25. */
  limit?: number;
  /** Next-page token returned by searchProteins. Ignored by other methods. */
  cursor?: string;
}

export interface SearchClient {
  search(query: string, options?: SearchOptions): Promise<SearchResponse>;
  searchProteins(query: string, options?: SearchOptions): Promise<SearchResponse>;
  structuresForProtein(protein: ProteinResult | string, options?: SearchOptions): Promise<SearchResponse>;
  structuresForArticle(article: ArticleResult, options?: SearchOptions): Promise<SearchResponse>;
}
