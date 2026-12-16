/** Badge templates: core built-ins + custom JSON (new ids or overrides of built-ins) stored in settings. */
import { type BadgeTemplate, BUILTIN_TEMPLATES, getBuiltinTemplate, validateTemplate } from '@orbit/badge-core';
import { HttpError } from './http.ts';
import type { Settings } from './settings.ts';

const KEY = (id: string) => `template:${id}`;

export interface TemplateInfo {
  id: string;
  name: string;
  description?: string;
  builtin: boolean;
  overridden: boolean;
  page: BadgeTemplate['page'];
  badge: BadgeTemplate['badge'];
  badgesPerSheet: number;
}

export class Templates {
  private settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  private custom(id: string): BadgeTemplate | undefined {
    return this.settings.getRaw<BadgeTemplate | undefined>(KEY(id), undefined);
  }

  get(id: string): BadgeTemplate | undefined {
    return this.custom(id) ?? getBuiltinTemplate(id);
  }

  require(id: string): BadgeTemplate {
    const t = this.get(id);
    if (!t) throw new HttpError(404, `template ${id} not found`);
    return t;
  }

  list(): TemplateInfo[] {
    const ids = new Set<string>(BUILTIN_TEMPLATES.map((t) => t.id));
    for (const k of this.settings.keysWithPrefix('template:')) ids.add(k.slice('template:'.length));
    return [...ids].map((id) => {
      const t = this.get(id)!;
      const builtin = !!getBuiltinTemplate(id);
      return {
        id,
        name: t.name,
        description: t.description,
        builtin,
        overridden: builtin && !!this.custom(id),
        page: t.page,
        badge: t.badge,
        badgesPerSheet: new Set(t.slots.map((s) => s.badge)).size,
      };
    });
  }

  /** Validate and store (create or override). */
  put(id: string, body: unknown): BadgeTemplate {
    const json = { ...(body as Record<string, unknown>), id };
    const v = validateTemplate(json);
    if (!v.ok) throw new HttpError(400, 'invalid template', { errors: v.errors });
    if (JSON.stringify(v.template).length > 200_000) throw new HttpError(413, 'template too large');
    this.settings.setRaw(KEY(id), v.template);
    return v.template;
  }

  /** Remove a custom template / revert a built-in to its original. */
  remove(id: string): { reverted: boolean; deleted: boolean } {
    if (!this.custom(id)) throw new HttpError(404, `template ${id} has no custom version`);
    this.settings.deleteRaw(KEY(id));
    return { reverted: !!getBuiltinTemplate(id), deleted: !getBuiltinTemplate(id) };
  }
}
