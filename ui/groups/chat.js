/**
 * Browser component group: registers the chat elements and exports the chat
 * sidebar width constants.
 * Needs DOM globals (a browser or Symbiote SSR) at import time.
 */

export { ChatMessageItem, stringifyBlock, truncateResult } from '../../chat/ChatMessageItem/ChatMessageItem.js';
export { ChatTranscript } from '../../chat/ChatTranscript/ChatTranscript.js';
export { ChatComposer } from '../../chat/ChatComposer/ChatComposer.js';
export { ChatWorkspace } from '../../chat/ChatWorkspace/ChatWorkspace.js';
export { ChatList } from '../../chat/ChatList/ChatList.js';
export { ChatListItem } from '../../chat/ChatListItem/ChatListItem.js';
export {
  AUTO_COLLAPSE_WIDTH,
  AUTO_UNCOLLAPSE_WIDTH,
  COLLAPSE_DRAG_THRESHOLD,
  COLLAPSED_NAV_WIDTH,
  ChatSidebarShell,
  DEFAULT_NAV_WIDTH,
  MAX_NAV_WIDTH,
  MIN_NAV_WIDTH,
  clampChatSidebarWidth,
} from '../../chat/ChatSidebar/ChatSidebar.js';
export { ChatSidebarItem, ChatSidebarSubItem } from '../../chat/ChatSidebarItem/ChatSidebarItem.js';
