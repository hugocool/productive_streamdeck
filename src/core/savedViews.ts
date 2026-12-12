import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { RealRunner } from '../adapters/aerospaceRunner';
import { executePlan } from './executePlan';
import { Plan } from './plan';

type View = Record<string, string>;
export type SavedView = { name: string; visible: View };
const filename = 'state/deck-views.json';

function entries(raw: string): Array<[string, string]> {
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.length) throw Error('Empty workspace snapshot');
  return rows.map((row) => {
    const monitor = Number(row['monitor-id']);
    const workspace = row.workspace;
    if (
      !Number.isInteger(monitor) ||
      monitor < 1 ||
      typeof workspace !== 'string' ||
      !workspace ||
      workspace.startsWith('-')
    ) {
      throw Error('Invalid workspace');
    }
    return [String(monitor), workspace];
  });
}

/** Refuse a stale mapping before changing which workspace is visible. */
export function recallPlan(view: View, available: View, focus: string): Plan {
  if (
    !Object.prototype.hasOwnProperty.call(view, focus) ||
    Object.keys(view).length !== Object.keys(available).length ||
    Object.entries(view).some(([monitor, ws]) => available[monitor] !== ws)
  ) {
    throw Error('Workspace mapping changed');
  }
  const commands = Object.values(view).map((ws) => ['workspace', ws]);
  commands.push(['focus-monitor', focus]);
  return {
    id: 'recall_' + Date.now(),
    createdAt: new Date().toISOString(),
    effects: [],
    steps: commands.map((args) => ({ tool: 'aerospace', kind: 'mutate', args }))
  };
}

export class SavedViews {
  private runner = new RealRunner(2500);
  slots: Array<SavedView | null> = [null, null, null, null];
  current = -1;
  online = false;
  private readonly format = ['--format', '%{monitor-id} %{workspace}', '--json'];

  async load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(filename, 'utf8'));
      if (
        !Array.isArray(data) ||
        data.length !== 4 ||
        data.some(
          (v) => v !== null && (typeof v.name !== 'string' || !v.visible || typeof v.visible !== 'object')
        )
      )
        throw Error('Invalid views');
      this.slots = data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private async visible(): Promise<View> {
    const raw = await this.runner.run(['list-workspaces', '--monitor', 'all', '--visible', ...this.format]);
    return Object.fromEntries(entries(raw));
  }

  async refresh(): Promise<void> {
    try {
      const visible = await this.visible();
      this.online = true;
      this.current = this.slots.findIndex(
        (slot) =>
          slot &&
          Object.keys(slot.visible).length === Object.keys(visible).length &&
          Object.keys(visible).every((id) => visible[id] === slot.visible[id])
      );
    } catch {
      this.online = false;
      this.current = -1;
    }
  }

  async save(slot: number, name: string): Promise<void> {
    const visible = await this.visible();
    if (process.env.DRY_RUN === '1') return;
    const updated = this.slots.slice();
    updated[slot] = { name, visible };
    await mkdir('state', { recursive: true, mode: 0o700 });
    await writeFile(filename + '.tmp', JSON.stringify(updated), { mode: 0o600 });
    await rename(filename + '.tmp', filename);
    this.slots = updated;
    this.current = slot;
  }

  async recall(slot: number): Promise<void> {
    const view = this.slots[slot]?.visible;
    if (!view) throw Error('Missing view');
    const [all, focused] = await Promise.all([
      this.runner.run(['list-workspaces', '--monitor', 'all', ...this.format]),
      this.runner.run(['list-workspaces', '--focused', ...this.format])
    ]);
    const available: View = {};
    for (const [monitor, workspace] of entries(all)) {
      if (!available[monitor] || view[monitor] === workspace) available[monitor] = workspace;
    }
    const plan = recallPlan(view, available, entries(focused)[0][0]);
    await executePlan(plan, this.runner, { dryRun: process.env.DRY_RUN === '1' });
    await this.refresh();
  }
}
