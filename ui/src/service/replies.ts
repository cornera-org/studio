import type {
  ChannelInfo,
  CloudCopy,
  CloudInfo,
  CloudPage,
  CornerReport,
  Imagery,
  Imported,
  ReceiverInfo,
  Release,
  RemoteInfo,
  Request,
  SessionDetail,
  Start,
  Stats,
} from "./types.ts";

/** What the service answers to each request. The others only succeed. */
interface Replies {
  start: Start;
  import: Imported;
  add_car: string;
  add_example: string;
  open: SessionDetail;
  series: ArrayBuffer;
  stats: (Stats | null)[][];
  corners: CornerReport[];
  check_formula: ChannelInfo;
  find_imagery: Imagery;
  image: ArrayBuffer;
  save_key: string[];
  list_recordings: RemoteInfo[];
  receive: ReceiverInfo;
  cloud_sign_in: string;
  cloud_account: CloudInfo;
  cloud_sign_out: CloudInfo;
  cloud_recordings: CloudPage;
  cloud_follow: string;
  cloud_copy: CloudCopy;
  newer_version: Release | null;
}

export type ReplyTo<R extends Request> = R["do"] extends keyof Replies ? Replies[R["do"]] : null;
