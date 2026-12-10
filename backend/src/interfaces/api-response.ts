import type { ValidationDetails } from "../errors/index.js";

export interface Pagination {
  page: number;
  limit: number;
  total: number;
}

export interface ApiSuccess<T> {
  success: true;
  message: string;
  data: T;
  pagination?: Pagination;
}

export interface ApiFailure {
  success: false;
  message: string;
  error: { code: string; details: ValidationDetails | null };
  requestId: string;
}
