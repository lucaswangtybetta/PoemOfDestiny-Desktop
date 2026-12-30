import { z } from 'zod';

export const APP_ONLY_META = { ui: { visibility: ['app'] as const } };

type AppActionExtra = { signal: AbortSignal };
type AppActionResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

interface RegisteredAppAction {
  getSchema: () => z.ZodObject<z.ZodRawShape>;
  handler: (args: Record<string, unknown>, extra: AppActionExtra) => Promise<AppActionResult> | AppActionResult;
}

// 每个 MCP 服务实例拥有自己的表，避免不同数据目录共享上次挂载的处理器。
export function createAppActionRegistry() {
  const appActions = new Map<string, RegisteredAppAction>();

  // 侧栏专用操作从这里注册，UI 通过 callAppTool 调用。story_app_call 统一校验参数并处理大载荷分片。
  // 接入新操作前先查已有 action。多个入口共用的业务规则放在对应业务模块，避免各自实现。
  function registerAppAction<TShape extends z.ZodRawShape>(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema: TShape;
      _meta?: typeof APP_ONLY_META;
    },
    handler: (
      args: z.infer<z.ZodObject<TShape>>,
      extra: AppActionExtra,
    ) => Promise<AppActionResult> | AppActionResult,
  ) {
    let compiledSchema: z.ZodObject<z.ZodRawShape> | null = null;
    appActions.set(name, {
      getSchema: () => (compiledSchema ??= z.object(config.inputSchema)),
      handler: handler as RegisteredAppAction['handler'],
    });
  }
  return { appActions, registerAppAction };
}

export type RegisterAppAction = ReturnType<typeof createAppActionRegistry>['registerAppAction'];
