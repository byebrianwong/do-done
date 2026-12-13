export interface LocalSupabase {
  url: string;
  anonKey: string;
  serviceKey: string;
}
export function localSupabase(): LocalSupabase;
export function queryLocal(sql: string): unknown[];
