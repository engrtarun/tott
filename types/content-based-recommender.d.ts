declare module 'content-based-recommender' {
  export type RecommenderDocument = {
    id: string;
    content: string;
  };

  export type SimilarDocument = {
    id: string;
    score: number;
  };

  export type RecommenderOptions = {
    minScore?: number;
    maxSimilarDocuments?: number;
    maxVectorSize?: number;
  };

  export default class ContentBasedRecommender {
    constructor(options?: RecommenderOptions);
    train(documents: RecommenderDocument[]): void;
    getSimilarDocuments(id: string, start?: number, limit?: number): SimilarDocument[];
  }
}
