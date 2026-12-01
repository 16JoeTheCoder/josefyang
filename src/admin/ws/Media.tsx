/** Media workspace: the library (search, uses, replacement). Loads its own pages; nothing is bootstrapped. */
import type { WsProps } from "../App";
import { Library } from "../Library";

export default function Media({ route }: WsProps) {
  return <Library route={route} />;
}
