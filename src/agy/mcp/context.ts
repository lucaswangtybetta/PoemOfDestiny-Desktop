import type { StoryLogStore } from '../../core/story-log.js';
import type { TavernStorage } from '../../core/storage.js';
import type { TavernConfig } from '../../core/types.js';
import type * as AnalyzerRunnerModule from '../analyzer-runner.js';
import type * as TableDbRunnerModule from '../table-db-runner.js';
import type * as CommitTurnModule from '../commit-turn.js';
import type * as CompanionWebModule from '../companion-web.js';
import type * as ImDispatcherModule from '../im-dispatcher.js';
import type * as TurnDeltaModule from '../turn-delta.js';
import type * as ImProgressModule from '../im-progress.js';
import type * as PromptAssemblerModule from '../../core/prompt-assembler.js';
import type * as BopomofoFilterModule from '../../core/bopomofo-filter.js';
import type { RegisterAppAction } from './registry.js';

export { getActiveStoryKey } from '../../core/story-log.js';
export const DEFAULT_SESSION_ID = 'default';

// 这里只描述按需加载的引擎。保持 type-only 导入，避免注册动作时就启动外部通道。
export interface HeavySubsystems {
  analyzerRunner: typeof AnalyzerRunnerModule;
  tableDbRunner: typeof TableDbRunnerModule;
  commitTurn: typeof CommitTurnModule;
  companionWeb: typeof CompanionWebModule;
  imDispatcher: typeof ImDispatcherModule;
  turnDelta: typeof TurnDeltaModule;
  imProgress: typeof ImProgressModule;
  promptAssembler: typeof PromptAssemblerModule;
  bopomofoFilter: typeof BopomofoFilterModule;
  imRelayManager: InstanceType<typeof ImDispatcherModule.ImRelayManager>;
  companionWebManager: InstanceType<typeof CompanionWebModule.CompanionWebManager>;
}

// 仅注入与当前 MCP 实例绑定的服务。业务模块通过 Pick 声明用到的部分，
// 普通解析函数和类型可从原模块直接导入；不要反向导入 mcp-server.ts。
export interface ActionContext {
  registerAppAction: RegisterAppAction;
  storage: TavernStorage;
  storyLog: StoryLogStore;
  getHeavySubsystems(): HeavySubsystems;
  buildBootstrapPayload(): Record<string, unknown>;
  importBootstrapPayload(asset: { resourceOrigins?: string[] }): Record<string, unknown>;
  syncAppResourceMetadata(): void;
  syncSessionToStoryKey(config: TavernConfig, storyKey: string): void;
  ensureEjsReadyForActiveOpening(): Promise<void>;
}
