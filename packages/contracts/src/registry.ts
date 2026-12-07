import { authMe, authSignIn, authSignOut } from './auth';
import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
} from './customers';
import type { AnyOperation } from './operation';

/** Every operation of the API. Routes, OpenAPI, the typed client and (read-only) MCP tools are generated from this list. */
export const operations: readonly AnyOperation[] = [
  authSignIn, authSignOut, authMe,
  customersList, customersGet, customersCreate, customersUpdate, customersArchive, customersUnarchive, customersDelete,
];
