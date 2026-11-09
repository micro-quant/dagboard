// What every operation's run takes and gives, and how it reads the gateway's answers and writes
// the model's.

import { fromJson, toJson, type DescMessage, type JsonValue, type MessageShape } from '@bufbuild/protobuf';
import type { Widget } from '@microquant/contracts/ai';
import type { OperationResult } from '../operations.ts';
import type { Args } from './args.ts';

/** Calls one of the operation's gateway methods. */
export type Call = (method: string, body: unknown) => Promise<unknown>;
/** The catalogue's entries for the widget packages the user installed. */
export type Installed = () => Promise<Widget[]>;
export type Run = (args: Args, call: Call, org: string, installed: Installed) => Promise<OperationResult>;

// An answer in the gateway's JSON, read as the message it is
export const message = <Desc extends DescMessage>(schema: Desc, json: unknown): MessageShape<Desc> =>
  fromJson(schema, (json ?? {}) as JsonValue, { ignoreUnknownFields: true });

// What the model gets: protojson without unpopulated fields, as ai-assistant writes it
export const compact = <Desc extends DescMessage>(schema: Desc, value: MessageShape<Desc>): string => JSON.stringify(toJson(schema, value));
