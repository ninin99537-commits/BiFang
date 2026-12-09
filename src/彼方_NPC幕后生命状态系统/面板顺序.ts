// 彼方 · 面板自定义排序（只影响面板显示，不进注入路径）
// 移除 NPC 时面板顺序里留着原名（不删），渲染时过滤掉已不存在的名字，避免误删重加丢位置。

type 排序数据 = { 名单?: string[]; NPC?: Record<string, any>; 面板顺序?: string[] } | null | undefined;

function 干净顺序(值: unknown): string[] {
  return Array.isArray(值) ? 值.map(名 => String(名 ?? '').trim()).filter(Boolean) : [];
}

function 合并去重(列表们: string[][]): string[] {
  const 见过 = new Set<string>();
  const 结果: string[] = [];
  for (const 列表 of 列表们) {
    for (const 名 of 列表) {
      if (见过.has(名)) continue;
      见过.add(名);
      结果.push(名);
    }
  }
  return 结果;
}

export function 基准顺序(数据: 排序数据): string[] {
  const 名单 = 干净顺序(数据?.名单);
  const 卡名 = Object.keys(数据?.NPC ?? {});
  const 存在 = new Set([...名单, ...卡名]);
  return 合并去重([干净顺序(数据?.面板顺序).filter(名 => 存在.has(名)), 名单, 卡名]);
}

export function 排列名单(数据: 排序数据): string[] {
  const 名单 = new Set(干净顺序(数据?.名单));
  return 基准顺序(数据).filter(名 => 名单.has(名));
}

export function 排列卡片(数据: 排序数据): Array<[string, any]> {
  const 卡们 = 数据?.NPC ?? {};
  const 顺序 = 合并去重([干净顺序(数据?.面板顺序).filter(名 => !!卡们[名]), Object.keys(卡们)]);
  return 顺序.map(名 => [名, 卡们[名]] as [string, any]);
}

export function 重排(顺序: string[], 从: number, 到: number): string[] {
  const 新 = Array.isArray(顺序) ? [...顺序] : [];
  if (!Number.isInteger(从) || !Number.isInteger(到) || 从 < 0 || 从 >= 新.length || 到 < 0 || 到 >= 新.length || 从 === 到)
    return 新;
  const [项] = 新.splice(从, 1);
  新.splice(到, 0, 项);
  return 新;
}

export function 重排子集(全序: string[], 子集: string[], 从: number, 到: number): string[] {
  const 新全序 = Array.isArray(全序) ? [...全序] : [];
  const 旧子集 = Array.isArray(子集) ? [...子集] : [];
  const 新子集 = 重排(旧子集, 从, 到);
  if (新子集.length !== 旧子集.length) return 新全序;
  const 子集集 = new Set(旧子集);
  let 游标 = 0;
  return 新全序.map(名 => (子集集.has(名) ? 新子集[游标++] : 名));
}
