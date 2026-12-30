import React, { useRef, useState } from 'react';
import type { RegexScript } from '../../core/types';
import { isRegexImportJson, parseRegexImportJson } from '../../core/regex-parser';
import { callAppTool } from '../app-rpc';
import type { PendingRegexImport, PresetSummary, RegexTarget } from '../app-model';
import { RegexManager, type RegexImportMode, type RegexMutation, type RegexSummary } from '../RegexManager';
import { prepareGlobalHelperImport } from '../GlobalHelperManager';
import type { RefObject } from 'react';
import type { AppClient, AppToolCall } from '../app-model';
import type { StageUpload } from '../upload';

export interface LibraryActions {
  appRef: RefObject<AppClient | null>;
  callTool: AppToolCall;
  setStatusMsg: (message: string) => void;
  stageUploadText: StageUpload;
}

// 正则 JSON 和预设共用文件入口与请求编号。切换到角色页时仍须保留待确认的导入和写入锁。
export function useScriptLibrary(
  { appRef, callTool, setStatusMsg, stageUploadText }: LibraryActions,
  activePreset: PresetSummary | null,
) {
  const [pendingRegexImport, setPendingRegexImport] = useState<PendingRegexImport | null>(null);
  const [regexBusy, setRegexBusy] = useState(false);
  const regexBusyRef = useRef(false);
  const regexFileRequestRef = useRef(0);
  async function handlePresetUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    e.currentTarget.value = '';
    const targetId = activePreset?.id;
    const request = ++regexFileRequestRef.current;
    setStatusMsg(`正在解析社区预设 ${file.name}...`);
    try {
      const jsonText = await file.text();
      if (request !== regexFileRequestRef.current) return;
      const raw: unknown = JSON.parse(jsonText);
      if (isRegexImportJson(raw)) {
        stageRegexImport({ scope: 'preset', targetId }, file.name, jsonText, raw);
        return;
      }
      const staged = await stageUploadText(jsonText, `预设 ${file.name}`);
      if (!staged) return;
      const ok = await callTool('story_app_import_preset', {
        filename: file.name,
        ...staged,
        setActive: true,
      });
      if (ok) {
        setStatusMsg(`已导入并启用预设: ${file.name}`);
      }
    } catch (err) {
      if (request === regexFileRequestRef.current) {
        setStatusMsg(`导入预设失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function importGlobalHelpers(file: File) {
    let saved = false;
    await runScriptMutation(async () => {
      try {
        const text = prepareGlobalHelperImport(await file.text(), file.name);
        const staged = await stageUploadText(text, '全局助手');
        if (!staged) return;
        const result = await callTool('story_app_import_helper_script', { filename: file.name, mode: 'append', ...staged });
        if (result?.config) {
          saved = true;
          setStatusMsg('全局助手已导入，请手动启用可信脚本。');
        }
      } catch (err) {
        setStatusMsg(`导入助手脚本失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    return saved;
  }

  function toggleGlobalHelper({ id, index }: { id: string; index: number }, enabled: boolean) {
    return runScriptMutation(async () => {
      if (await callTool('story_app_toggle_global_helper', { id, index, enabled })) {
        setStatusMsg(enabled ? '已启用全局助手。' : '已停用全局助手。');
      }
    });
  }

  function stageRegexImport(target: RegexTarget, fileName: string, jsonText: string, raw: unknown) {
    const count = parseRegexImportJson(raw).length;
    setPendingRegexImport({ ...target, fileName, jsonText, count });
    setStatusMsg(target.scope === 'preset' && !target.targetId
      ? '已识别正则 JSON。请先激活要导入的预设。'
      : '已识别正则 JSON。请选择追加合并或覆盖替换。');
  }

  async function handleRegexFile(target: RegexTarget, file: File) {
    const request = ++regexFileRequestRef.current;
    try {
      const jsonText = await file.text();
      if (request !== regexFileRequestRef.current) return;
      stageRegexImport(target, file.name, jsonText, JSON.parse(jsonText));
    } catch (error) {
      if (request === regexFileRequestRef.current) {
        setStatusMsg(`读取正则失败: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function runScriptMutation(operation: () => Promise<void>) {
    if (regexBusyRef.current) return;
    regexBusyRef.current = true;
    setRegexBusy(true);
    try {
      await operation();
    } finally {
      regexBusyRef.current = false;
      setRegexBusy(false);
    }
  }

  async function loadRegexRule(target: RegexTarget, index: number, revision: string): Promise<RegexScript> {
    const app = appRef.current;
    if (!app) throw new Error('酒馆面板尚未连接');
    let offset = 0;
    const parts: string[] = [];
    for (;;) {
      const result = await callAppTool(app, 'story_app_get_regex', { ...target, revision, index, offset });
      if (result.isError) {
        throw new Error(result.content?.flatMap(item => item.type === 'text' ? [item.text] : []).join(' ') || '读取正则失败');
      }
      const page = result.structuredContent as { chunk?: string; next?: number | null } | undefined;
      if (!page || typeof page.chunk !== 'string' || !page.chunk.length) throw new Error('正则内容读取不完整');
      parts.push(page.chunk);
      if (page.next === null) break;
      if (page.next !== offset + page.chunk.length) throw new Error('正则分页位置无效');
      offset = page.next;
    }
    return JSON.parse(parts.join('')) as RegexScript;
  }

  function renderRegexManager(
    title: string, target: RegexTarget, revision: string | undefined, rules: RegexSummary[] = [],
  ) {
    const pending = pendingRegexImport?.scope === target.scope &&
      (pendingRegexImport.targetId === target.targetId ||
        (target.scope === 'preset' && pendingRegexImport.targetId === undefined))
      ? pendingRegexImport : undefined;
    return (
      <RegexManager
        key={`${target.scope}:${target.targetId ?? ''}`}
        title={title}
        rules={rules}
        revision={revision}
        disabled={regexBusy || !revision}
        pendingImport={pending}
        loadRule={(index, loadedRevision) => loadRegexRule(target, index, loadedRevision)}
        saveRule={async (index, loadedRevision, patch) => {
          if (regexBusyRef.current) throw new Error('另一项正则操作正在执行，请稍后重试');
          await runScriptMutation(async () => {
            const staged = await stageUploadText(JSON.stringify(patch), '正则修改');
            if (!staged) throw new Error('正则修改上传未完成');
            const result = await callTool('story_app_edit_regex', {
              ...target, revision: loadedRevision, index, ...staged,
            }, { throwOnError: true });
            if (!result?.config) throw new Error('未收到正则保存确认，请刷新列表后重试');
            setStatusMsg('正则脚本已保存。');
          });
        }}
        onPickFile={file => handleRegexFile(target, file)}
        onCancelImport={() => setPendingRegexImport(null)}
        onImport={(mode: RegexImportMode) => {
          if (!pending || !revision) return;
          void runScriptMutation(async () => {
            const staged = await stageUploadText(pending.jsonText, `正则 ${pending.fileName}`);
            if (!staged) return;
            setStatusMsg(`正在导入正则 ${pending.fileName}...`);
            const ok = await callTool('story_app_import_regex', { ...target, revision, mode, ...staged });
            if (!ok) return;
            setPendingRegexImport(current => current === pending ? null : current);
            setStatusMsg(`已${mode === 'replace' ? '覆盖导入' : '追加导入'} ${pending.count} 条正则到${title}。`);
          });
        }}
        onManage={(mutation: RegexMutation) => {
          if (!revision) return;
          void runScriptMutation(async () => {
            const ok = await callTool('story_app_manage_regex', { ...target, revision, ...mutation });
            if (!ok) return;
            const action = mutation.action === 'clear' ? '清空'
              : mutation.action === 'delete' ? '删除' : mutation.disabled ? '停用' : '启用';
            setStatusMsg(`已${action}${title}${mutation.action === 'clear' ? '' : '中的一条规则'}。`);
          });
        }}
      />
    );
  }

  return {
    handlePresetUpload, importGlobalHelpers, toggleGlobalHelper, runScriptMutation, renderRegexManager, regexBusy,
    pendingRegexImport, setPendingRegexImport,
  };
}
