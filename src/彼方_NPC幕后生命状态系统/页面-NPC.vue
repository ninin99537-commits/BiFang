<template>
  <div class="bf-page bf-npc">
    <aside class="bf-directory" aria-label="人物索引">
      <header class="bf-directory-head"><span>人物索引</span><span class="bf-directory-count">{{ npcEntries.length }}</span></header>
      <p v-if="可拖动" id="bf-npc-sort-hint" class="bf-drag-hint bf-drag-hint-sm">拖动或按 Alt+↑/↓ 调整顺序，只影响显示</p>
      <div v-if="npcEntries.length === 0" class="bf-empty bf-directory-empty">
        <p class="bf-empty-text">还没有人物</p>
        <p class="bf-empty-hint">{{ autoTrackEnabled ? '在总览页添加一个名字，或更新一次让 AI 自动识别。' : '「正文新角色自动建档」已关闭，请在总览页手动添加名字。' }}</p>
      </div>
      <nav v-else ref="索引列表" class="bf-directory-list">
        <button v-for="[name, card] in npcEntries" :key="name" class="bf-dir-item" :class="{ active: selectedNpc === name, 'is-deceased': isDeceased(card), 'is-sleeping': !isDeceased(card) && 是休眠(card) }" :aria-current="selectedNpc === name ? 'true' : undefined" :aria-describedby="可拖动 ? 'bf-npc-sort-hint' : undefined" @click="selectedNpc = name" @keydown="键盘排序($event, 索引名字.indexOf(name))">
          <span class="bf-avatar bf-avatar-sm" :class="'bf-avatar-tone-' + 头像色号(name)" aria-hidden="true">{{ name.trim().slice(0, 1) || '?' }}</span>
          <span class="bf-dir-copy">
            <span class="bf-dir-name">{{ name }}<span v-if="isDeceased(card)" class="bf-dir-deceased">已故</span><span v-else-if="是休眠(card)" class="bf-dir-sleep">休眠</span></span>
            <span class="bf-dir-place" :title="card['位置'] || ''">{{ 简写位置[name] || '未知位置' }}</span>
          </span>
        </button>
      </nav>
    </aside>

    <article v-if="selectedNpcCard" ref="profileEl" class="bf-profile">
      <header class="bf-profile-head">
        <div class="bf-profile-lead">
          <span class="bf-avatar bf-avatar-lg" :class="'bf-avatar-tone-' + 头像色号(selectedNpc)" aria-hidden="true">{{ selectedNpc?.trim().slice(0, 1) || '?' }}</span>
          <div class="bf-profile-id">
            <div class="bf-profile-name-row">
              <h2 class="bf-profile-name">{{ selectedNpc }}</h2>
              <span v-if="立场提示" class="bf-stand" :title="立场悬停">立场：{{ 立场提示.文本 }}</span>
              <button v-if="selectedNpcCard['身份锚点'] && !editingNpc" class="bf-text-btn bf-lock-pill" :class="{ 'is-on': 锚点已锁 }" :disabled="updating" :aria-pressed="锚点已锁" :title="锚点已锁 ? '身份锚点已锁定: 幕后模型改不动它(你在编辑里照样能改)。点一下解锁' : '锁定身份锚点: 之后幕后模型不再改写它'" @click="切换锚点锁">
                <PhLock v-if="锚点已锁" :size="12" weight="fill" aria-hidden="true" /><PhLockOpen v-else :size="12" weight="regular" aria-hidden="true" />{{ 锚点已锁 ? '锚点已锁' : '锁锚点' }}
              </button>
              <span v-for="芯片 in 状态芯片们" :key="芯片.key" :class="芯片.cls" :title="芯片.title">{{ 芯片.文本 }}</span>
            </div>
            <p class="bf-profile-meta">{{ selectedNpcCard['身份锚点'] || selectedNpcCard['位置'] || '位置未记录' }}</p>
          </div>
        </div>
        <div class="bf-profile-actions">
          <button v-for="动作 in 头部动作们" :key="动作.key" :class="动作.cls" :disabled="动作.disabled" :title="动作.title" @click="动作.onClick">
            <component :is="动作.icon" v-if="动作.icon" :size="13" :weight="动作.weight || 'regular'" aria-hidden="true" />{{ 动作.文本 }}
          </button>
        </div>
      </header>

      <section v-if="deceasedDraft.open" ref="已故编辑区" class="bf-deceased-editor" aria-label="编辑已故信息" tabindex="-1">
        <div class="bf-deceased-editor-head"><span class="bf-deceased-editor-title">{{ 当前已故 ? '编辑已故档案' : '标记为已故' }}</span></div>
        <div class="bf-deceased-editor-fields">
          <label class="bf-deceased-field"><span class="bf-field-label">死亡时间</span><input v-model="deceasedDraft.time" class="bf-input bf-input-sm" type="text" placeholder="留空默认取当前剧情时间" :disabled="updating" /></label>
          <label class="bf-deceased-field"><span class="bf-field-label">死亡原因</span><textarea v-model="deceasedDraft.reason" class="bf-textarea bf-textarea-sm" rows="2" placeholder="填写死亡原因或经过" :disabled="updating"></textarea></label>
        </div>
        <div class="bf-deceased-editor-actions">
          <button class="bf-btn bf-btn-sm bf-btn-primary" :disabled="updating" @click="submitDeceased"><PhCheck :size="13" weight="bold" aria-hidden="true" />确认</button>
          <button class="bf-btn bf-btn-sm" :disabled="updating" @click="closeDeceasedEditor">取消</button>
        </div>
      </section>

      <section v-if="当前已故" class="bf-deceased-archive" aria-label="已故档案">
        <header class="bf-deceased-archive-head"><h3 class="bf-deceased-archive-title">已故档案</h3></header>
        <dl class="bf-deceased-archive-grid">
          <div v-for="行 in 已故档案行" :key="行.标签" class="bf-deceased-archive-row"><dt class="bf-field-label">{{ 行.标签 }}</dt><dd>{{ 行.值 }}</dd></div>
        </dl>
        <p class="bf-deceased-archive-note">已停止幕后推演，世界书仅保留上述四项以防剧情遗忘</p>
      </section>

      <section class="bf-now" aria-label="当前状态">
        <div class="bf-now-main">
          <span class="bf-field-label">当前在做</span>
          <textarea v-if="editingNpc" v-model="editDraft['当前在做']" class="bf-textarea bf-textarea-sm" rows="3" aria-label="当前在做"></textarea>
          <p v-else class="bf-now-doing" :class="{ 'is-long': cleanText(selectedNpcCard['当前在做']).length > 44 }">{{ cleanText(selectedNpcCard['当前在做']) || '还没有记录。' }}</p>
        </div>
        <dl class="bf-now-side">
          <div v-for="项 in 当前侧栏项" :key="项.键" class="bf-now-item" :class="{ 'is-long': 项.长判断 && !editingNpc && cleanText(selectedNpcCard[项.键]).length > 28 }">
            <dt class="bf-field-label">{{ 项.键 }}</dt>
            <dd>
              <textarea v-if="editingNpc" v-model="editDraft[项.键]" class="bf-textarea bf-textarea-sm" :rows="项.rows" :aria-label="项.键"></textarea>
              <template v-else>{{ cleanText(selectedNpcCard[项.键]) || '未记录' }}</template>
            </dd>
          </div>
        </dl>
        <p v-if="生活状态条目.length" class="bf-now-life">
          <span v-for="条 in 生活状态条目" :key="条.类" class="bf-now-life-item"><b class="bf-now-life-label">{{ 条.类 }}</b> {{ 条.时间 }}<template v-if="条.距今"> · {{ 条.距今 }}</template></span>
        </p>
        <p v-else-if="selectedNpcCard['生活状态']" class="bf-now-life">{{ cleanText(selectedNpcCard['生活状态']) }}</p>
      </section>

      <section class="bf-ledger" aria-labelledby="bf-ledger-title">
        <header class="bf-section-head"><h3 id="bf-ledger-title">未了之事</h3><span class="bf-block-aside">进行中 {{ 进行中数 }} / 上限 {{ 台账上限 }}</span></header>
        <p v-if="台账条目.length === 0" class="bf-ledger-empty">账上还没有事情。</p>
        <p v-else-if="可见台账.length === 0" class="bf-ledger-empty">没有进行中的事。</p>
        <ul v-else class="bf-ledger-list">
          <li v-for="事务 in 可见台账" :key="事务.编号" class="bf-ledger-item" :class="'is-' + 状态类(事务.状态)">
            <button class="bf-check" :class="{ checked: 事务.状态 === '已完成' }" :disabled="updating" :aria-label="事务.状态 === '已完成' ? `把 ${事务.编号} 重新标为进行中` : `把 ${事务.编号} 标为已完成`" :aria-pressed="事务.状态 === '已完成'" @click="改事务(事务, 事务.状态 === '已完成' ? '进行中' : '已完成')">
              <span class="bf-check-box" aria-hidden="true"><PhCheck v-if="事务.状态 === '已完成'" :size="11" weight="bold" /><span v-else-if="事务.状态 === '已作废'" class="bf-check-dash"></span></span>
            </button>
            <div class="bf-ledger-main">
              <div class="bf-ledger-line">
                <span class="bf-ledger-text">{{ 事务.内容 }}</span>
                <time v-if="事务.时间" class="bf-ledger-time">{{ 事务.时间 }}</time>
                <button class="bf-text-btn bf-ledger-edit" :aria-expanded="展开事务 === 事务.编号" :aria-label="`修改 ${事务.编号} 的状态或结果`" @click="展开事务 = 展开事务 === 事务.编号 ? null : 事务.编号">{{ 展开事务 === 事务.编号 ? '收起' : '修改' }}</button>
              </div>
              <p v-if="事务.依据" class="bf-ledger-result-text bf-ledger-source" :title="事务.依据">原话：{{ 事务.依据 }}</p>
              <p v-if="事务.结果" class="bf-ledger-result-text">结果：{{ 事务.结果 }}<template v-if="事务.完成方式 === '幕后'">（幕后）</template></p>
              <div v-if="展开事务 === 事务.编号" class="bf-ledger-editor">
                <input v-model="结果草稿[事务.编号]" class="bf-input bf-input-sm" :placeholder="事务.结果 ? '改写结果 / 作废原因' : '结果 / 作废原因'" :aria-label="`${事务.编号} 的结果或作废原因`" :disabled="updating" />
                <div class="bf-state-group" role="group" :aria-label="`修改 ${事务.编号} 的状态`">
                  <button v-for="状态 in 台账状态表" :key="状态" class="bf-state-btn" :class="{ active: 事务.状态 === 状态 }" :disabled="updating" :aria-pressed="事务.状态 === 状态" :title="`把 ${事务.编号} 标记为${状态}`" @click="改事务(事务, 状态)">{{ 状态 }}</button>
                </div>
              </div>
            </div>
          </li>
        </ul>
        <button v-if="已了结数 > 0" type="button" class="bf-text-btn bf-ledger-fold" :aria-expanded="已办展开" @click="已办展开 = !已办展开">{{ 已办展开 ? '收起已了结的事' : `已了结 ${已了结数} 件，展开查看` }}</button>
        <div class="bf-ledger-add">
          <button v-if="!新增展开" class="bf-text-btn" @click="新增展开 = true">+ 新增事务</button>
          <template v-else>
            <input v-model="新增事务草稿" class="bf-input bf-input-sm" placeholder="要做什么" aria-label="新增一条事务" :disabled="updating" @keyup.enter="提交新增" />
            <button class="bf-btn bf-btn-sm" :disabled="updating || !新增事务草稿.trim()" title="新增一条事务（内容写下即冻结）" @click="提交新增">添加</button>
            <button class="bf-text-btn" @click="取消新增">取消</button>
          </template>
        </div>
      </section>

      <section v-if="!editingNpc && 立场提示" class="bf-block" aria-labelledby="bf-stand-title">
        <header class="bf-section-head"><h3 id="bf-stand-title">对主角立场</h3><span class="bf-block-aside" :title="立场悬停">当前 <b>{{ 立场提示.文本 }}</b></span></header>
        <div class="bf-stand-bar-wrap" :title="立场悬停">
          <div class="bf-scale bf-scale-stand" role="img" :aria-label="`对主角立场 ${立场提示.文本}`">
            <span v-for="(档, 序) in 立场档名们" :key="档" class="bf-scale-step" :class="{ 'is-now': 序 === 当前立场档序, 'is-neg': 序 === 当前立场档序 && 立场是负端档(档), 'is-past': 当前立场档序 >= 0 && 序 < 当前立场档序 }"><i></i><b>{{ 档 }}</b></span>
          </div>
          <p class="bf-stand-sub">非恋爱人物单轴距离 · 超过 {{ 立场衰减起算天数 }} 天未互动会缓慢向「路人」回落{{ immersiveMode ? '。' : '，悬停可查看机械数值。' }}</p>
        </div>
      </section>

      <RelationBody v-if="!editingNpc" :card="selectedNpcCard" :剧情时间="剧情时间文本" :immersive-mode="immersiveMode" />

      <section class="bf-notes" aria-labelledby="bf-notes-title">
        <header class="bf-section-head"><h3 id="bf-notes-title">人物侧记</h3></header>
        <p v-if="detailFields.length === 0" class="bf-hint">还没有可展示的侧记。</p>
        <dl v-if="!editingNpc && 外在纸条项.length" class="bf-appear-strip">
          <div v-for="项 in 外在纸条项" :key="项.键" class="bf-appear-cell"><dt :title="字段说明表[项.键] || 项.键">{{ 项.标签 }}</dt><dd>{{ cleanText(selectedNpcCard[项.键]) }}</dd></div>
        </dl>
        <template v-for="组 in 展示侧记分组" :key="组.key">
          <h4 class="bf-notes-group">{{ 组.标题 }}</h4>
          <dl class="bf-notes-grid">
            <div v-for="field in 组.字段" :key="field" class="bf-note" :class="{ 'is-wide': 列表字段.includes(field), 'is-secret': !editingNpc && (field === '藏起来的打算' || field === '暗线账本'), 'is-timeline': !editingNpc && field === '近期关键事件', 'is-rel': !editingNpc && field === '人际关系', 'is-know': !editingNpc && field === '知情' }">
              <dt v-if="editingNpc || field !== '往事'" :title="字段说明表[field] || field">
                <PhEyeSlash v-if="!editingNpc && (field === '藏起来的打算' || field === '暗线账本')" :size="12" weight="regular" aria-hidden="true" /><span>{{ field }}</span>
                <span v-if="!editingNpc && (field === '藏起来的打算' || field === '暗线账本')" class="bf-chip bf-chip-secret">仅幕后可见 · 不注入主 AI</span>
              </dt>
              <dd>
                <template v-if="editingNpc && 字段控件表[field]">
                  <select v-if="字段控件表[field].type === 'select'" v-model="editDraft[field]" class="bf-select bf-select-sm" :aria-label="field">
                    <option value="">{{ 字段控件表[field].空值文案 }}</option>
                    <option v-for="选项 in 字段控件表[field].选项" :key="选项" :value="选项">{{ 选项 }}</option>
                  </select>
                  <input v-else-if="字段控件表[field].type === 'number'" v-model="editDraft[field]" class="bf-input bf-input-sm" type="number" :min="字段控件表[field].min" :max="字段控件表[field].max" :step="字段控件表[field].step" :aria-label="field" />
                  <div v-else-if="字段控件表[field].type === 'tags'" class="bf-tag-picker" role="group" :aria-label="field">
                    <button v-for="词 in 字段控件表[field].词表" :key="词" type="button" class="bf-chip bf-chip-pick" :class="{ 'is-on': 草稿标签.includes(词) }" :disabled="!草稿标签.includes(词) && 草稿标签.length >= 字段控件表[field].上限" :aria-pressed="草稿标签.includes(词)" @click="切换标签(词)">{{ 词 }}</button>
                  </div>
                  <input v-else-if="字段控件表[field].type === 'input'" v-model="editDraft[field]" class="bf-input bf-input-sm" :placeholder="字段控件表[field].placeholder" :aria-label="field" />
                  <input v-else-if="字段控件表[field].type === 'date'" v-model="editDraft[field]" class="bf-input bf-input-sm" placeholder="YYYY-MM-DD HH:mm" :aria-label="field" />
                  <div v-else-if="字段控件表[field].type === 'cycle'" class="bf-split-row">
                    <select class="bf-select bf-select-sm" :value="生理阶段" aria-label="生理阶段" @change="设生理阶段(($event.target as HTMLSelectElement).value)">
                      <option value="">（未记录阶段）</option>
                      <option v-for="阶段名 in 生理阶段选项" :key="阶段名" :value="阶段名">{{ 阶段名 }}</option>
                    </select>
                    <input class="bf-input bf-input-sm" :value="生理明细" placeholder="Day 12/28 或 孕 16周+3天" aria-label="生理明细" @input="设生理明细(($event.target as HTMLInputElement).value)" />
                    <span v-if="周期长度" class="bf-readonly" title="周期长度是彼方锁定值，不可手改">/{{ 周期长度 }}</span>
                  </div>
                  <textarea v-else v-model="editDraft[field]" class="bf-textarea bf-textarea-sm" rows="2" :aria-label="field"></textarea>
                  <p class="bf-field-hint">{{ 字段控件表[field].提示 }}</p>
                </template>
                <div v-else-if="editingNpc && field === '生活状态'" class="bf-split-col">
                  <label v-for="类目 in 生活状态类目" :key="类目" class="bf-split-row"><span class="bf-split-label">{{ 类目 }}</span><input class="bf-input bf-input-sm" :value="生活状态项[类目]" :placeholder="`${类目}的时间与事件`" :aria-label="`生活状态 - ${类目}`" @input="设生活状态项(类目, ($event.target as HTMLInputElement).value)" /></label>
                  <p class="bf-field-hint">三项拼成「吃饭(…); 洗漱(…); 睡眠(…)」整份写回；空项不写进串。</p>
                </div>
                <div v-else-if="editingNpc && field === '近期关键事件'" class="bf-split-col">
                  <label v-for="序号 in 近期事件上限" :key="序号" class="bf-split-row"><span class="bf-split-label">{{ 序号 }}</span><input class="bf-input bf-input-sm" :value="近期事件项[序号 - 1]" :placeholder="`第 ${序号} 条（留空 = 该条不存在）`" :aria-label="`近期关键事件 第 ${序号} 条`" @input="设近期事件项(序号 - 1, ($event.target as HTMLInputElement).value)" /></label>
                  <p class="bf-field-hint">最多 3 条，按「；」拼回；清空某条即删该条。</p>
                </div>
                <textarea v-else-if="editingNpc" v-model="editDraft[field]" class="bf-textarea bf-textarea-sm" rows="2" :aria-label="field"></textarea>
                <details v-else-if="field === '往事'" class="bf-past-fold">
                  <summary>
                    <span class="bf-past-sum-left"><b>往事档案</b><span class="bf-past-sum-count">{{ 列表项(field).length }} 条 · {{ immersiveMode ? '沉浸遮罩中（点击展开查看）' : '长期记忆（仅幕后模型读取）' }}</span></span>
                    <span class="bf-past-sum-toggle"><span class="txt-open">展开查看</span><span class="txt-close">收起</span></span>
                  </summary>
                  <ul class="bf-past-list">
                    <li v-for="(条, 序) in 列表项(field)" :key="序"><span class="bf-past-who">{{ 拆往事条目(条).对象 }}</span><span class="bf-past-date">{{ 拆往事条目(条).日期 }}</span><span class="bf-past-text">{{ 拆往事条目(条).正文 }}</span></li>
                  </ul>
                </details>
                <div v-else-if="immersiveMode && (field === '藏起来的打算' || field === '暗线账本') && !临时看秘密" class="bf-secret-mask">
                  <button type="button" class="bf-text-btn" @click="临时看秘密 = true">（沉浸模式已隐藏秘密内容，点击临时查看）</button>
                </div>
                <div v-else-if="immersiveMode && field === '知情' && !临时看知情" class="bf-secret-mask">
                  <button type="button" class="bf-text-btn" @click="临时看知情 = true">（已遮罩知情账本，点击临时查看）</button>
                </div>
                <ul v-else-if="列表字段.includes(field)" class="bf-note-list">
                  <li v-for="(条, 序) in 列表项(field)" :key="序">
                    <template v-if="field === '近期关键事件'"><span class="bf-tl-date">{{ 拆日期事件(条).日期 }}</span><span class="bf-tl-rail" aria-hidden="true"><i></i></span><span class="bf-tl-text">{{ 拆日期事件(条).正文 }}</span></template>
                    <template v-else-if="field === '人际关系'"><span class="bf-rel-who">{{ 拆人际条目(条).对象 }}</span><span class="bf-rel-desc">{{ 拆人际条目(条).描述 }}</span></template>
                    <template v-else-if="field === '知情' && 知情展示(条).状态">
                      <div class="bf-know-top"><span class="bf-know-topic">{{ 知情展示(条).事 }}</span><span class="bf-know" :class="{ 'is-sensed': 知情展示(条).状态 === '察觉', 'is-unknown': 知情展示(条).状态 === '不知道' }">{{ 知情展示(条).状态 }}</span></div>
                      <span v-if="知情展示(条).括注" class="bf-know-note">{{ 知情展示(条).括注 }}</span>
                    </template>
                    <template v-else>{{ 条 }}</template>
                  </li>
                </ul>
                <template v-else>{{ cleanText(selectedNpcCard[field]) }}</template>
                <button v-if="!editingNpc && immersiveMode && (field === '藏起来的打算' || field === '暗线账本') && 临时看秘密" type="button" class="bf-text-btn bf-mask-rehide" @click="临时看秘密 = false">重新遮罩</button>
                <button v-if="!editingNpc && immersiveMode && field === '知情' && 临时看知情" type="button" class="bf-text-btn bf-mask-rehide" @click="临时看知情 = false">重新遮罩</button>
              </dd>
            </div>
          </dl>
        </template>
      </section>

      <details v-if="!editingNpc && 时间轴条目.length > 0" class="bf-past-fold bf-timeline-fold">
        <summary>
          <span class="bf-past-sum-left"><b>演变足迹</b><span class="bf-past-sum-count">{{ 时间轴条目.length }} 条 · 快照迁移 / 近期事件 / 往事</span></span>
          <span class="bf-past-sum-toggle"><span class="txt-open">展开查看</span><span class="txt-close">收起</span></span>
        </summary>
        <ul class="bf-footprint-list">
          <li v-for="项 in 时间轴条目" :key="项.id" class="bf-footprint-item" :class="'is-' + 项.来源">
            <span class="bf-footprint-time">{{ 项.时间 }}</span>
            <span class="bf-chip bf-footprint-tag">{{ 项.标签 }}</span>
            <span class="bf-footprint-text">{{ 项.内容 }}</span>
          </li>
        </ul>
      </details>
    </article>

    <div v-else class="bf-empty bf-profile-empty">
      <p class="bf-empty-text">从左侧选择一个人物</p>
      <p class="bf-empty-hint">角色卡里的状态、事务和侧记都会显示在这里。</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Component } from 'vue';
import { useSortable } from '@vueuse/integrations/useSortable';
import { PhCheck, PhEyeSlash, PhHeart, PhLock, PhLockOpen, PhMoon, PhPencilSimple, PhSun } from '@phosphor-icons/vue';
import { useNPC面板 } from './NPC面板';
import RelationBody from './页面-关系身体.vue';
import { 台账上限, 承诺紧迫度 } from './事务台账';
import { 拆分生活状态 } from './生活状态';
import { 位置简写表 } from './位置简写';
import { 是休眠, 死亡原因键, 死亡时间键, 主动交汇键, 已照面键 } from './卡字段';
import { 计算年龄与生日 } from './出生日期';
import { 渲染立场_面板, 立场档名们, 立场档键, 立场是负端档, 立场衰减起算天数 } from './立场规则';
import { toastSuccess } from './toast';

const {
  npcEntries, autoTrackEnabled, selectedNpc, selectedNpcCard, data, 头像色号,
  editingNpc, 是恋爱对象, 有恋爱数据, 切换恋爱对象, 锚点已锁, 切换锚点锁, 已休眠, 切换休眠状态, isDeceased, deceasedDraft, openDeceasedEditor, closeDeceasedEditor, submitDeceased, reviveCurrentNpc, startEditNpc, saveEditNpc, cancelEditNpc, updating,
  cleanText, editDraft, 台账条目, 状态类, 结果草稿, 台账状态表, 改事务,
  新增事务草稿, 新增一条事务, detailFields, 字段说明表, 列表字段, 列表项, 知情展示,
  字段控件表, 切换标签, 草稿标签,
  生活状态项, 设生活状态项, 生活状态类目, 近期事件项, 设近期事件项, 近期事件上限,
  生理阶段, 生理明细, 周期长度, 设生理阶段, 设生理明细, 生理阶段选项,
  拖动排序, 可拖动,
  immersiveMode, 时间轴条目,
} = useNPC面板();

const 索引列表 = ref<HTMLElement | null>(null);
const profileEl = ref<HTMLElement | null>(null);
const 已故编辑区 = ref<HTMLElement | null>(null);
const 已故触发按钮 = ref<HTMLElement | null>(null);
const 展开事务 = ref<string | null>(null);
const 新增展开 = ref(false);
const 已办展开 = ref(false);
const 临时看秘密 = ref(false);
const 临时看知情 = ref(false);
let sortable: ReturnType<typeof useSortable> | null = null;

const 索引名字 = computed(() => npcEntries.value.map(([名]) => 名));
const 剧情时间文本 = computed(() => String(toValue(data)?.['剧情时间'] ?? ''));
const 当前已故 = computed(() => isDeceased(toValue(selectedNpcCard)));
const 年龄生日提示 = computed(() => 计算年龄与生日(toValue(selectedNpcCard)?.['出生日期'], 剧情时间文本.value));
const 进行中数 = computed(() => 台账条目.value.filter(事务 => 事务.状态 === '进行中').length);
const 已了结数 = computed(() => 台账条目.value.length - 进行中数.value);
const 可见台账 = computed(() => (已办展开.value ? 台账条目.value : 台账条目.value.filter(事务 => 事务.状态 === '进行中')));
const 简写位置 = computed(() => 位置简写表(Object.fromEntries(npcEntries.value.map(([名, 卡]) => [名, 卡?.['位置']]))));
const 生活状态条目 = computed(() => 拆分生活状态(toValue(selectedNpcCard)?.['生活状态'], 剧情时间文本.value));
const 立场提示 = computed(() => 渲染立场_面板(toValue(selectedNpcCard), 剧情时间文本.value, 是恋爱对象.value));
const 立场悬停 = computed(() => {
  const 提示 = 立场提示.value;
  if (!提示) return '';
  return immersiveMode.value ? `对主角立场：${提示.文本}` : 提示.title;
});
const 当前立场档序 = computed(() => 立场档名们.indexOf(String(toValue(selectedNpcCard)?.[立场档键] ?? '').trim()));

const 状态芯片们 = computed(() => {
  const 列表: Array<{ key: string; cls: any; title: string; 文本: string }> = [];
  if (年龄生日提示.value) 列表.push({ key: 'age', cls: ['bf-chip bf-chip-age', { 'is-bday': !!年龄生日提示.value.提醒 }], title: `出生日期：${toValue(selectedNpcCard)?.['出生日期']}`, 文本: 年龄生日提示.value.面板文本 });
  if (当前已故.value) 列表.push({ key: 'dead', cls: 'bf-chip bf-chip-deceased', title: '已故：已停止幕后推演，世界书仅保留已故档案以防剧情遗忘', 文本: '已故' });
  else if (已休眠.value) 列表.push({ key: 'sleep', cls: 'bf-chip bf-chip-sleep', title: '休眠中：暂停幕后更新、不写入主 AI 世界书、不参与烟火联动', 文本: '休眠中' });
  if (!是恋爱对象.value && 有恋爱数据.value) 列表.push({ key: 'love', cls: 'bf-chip bf-chip-love', title: '恋爱已暂停（数值与名分保留，重新标记后接着算）', 文本: '恋爱已暂停' });
  if (toValue(selectedNpcCard)?.[已照面键] === '否') 列表.push({ key: 'unmet', cls: 'bf-chip', title: '尚未与主角正式照面', 文本: '未照面' });
  return 列表;
});

type 头部动作 = { key: string; cls: any; title?: string; disabled?: boolean; 文本: string; icon?: Component; weight?: string; onClick: () => void };
const 头部动作们 = computed<头部动作[]>(() => {
  if (editingNpc.value) {
    return [
      { key: 'save', cls: 'bf-btn bf-btn-sm bf-btn-primary', 文本: '保存', icon: PhCheck as Component, weight: 'bold', onClick: saveEditNpc },
      { key: 'cancel', cls: 'bf-btn bf-btn-sm', 文本: '取消', onClick: cancelEditNpc },
    ];
  }
  const 静 = 'bf-btn bf-btn-sm bf-btn-quiet';
  const 项: 头部动作[] = !当前已故.value
    ? [
        { key: 'sleep', cls: [静, { 'is-on': 已休眠.value }], disabled: updating.value, title: 已休眠.value ? '唤醒该人物（恢复参与幕后更新、世界书注入与烟火联动）' : '让该人物进入休眠（保留档案，但暂停幕后更新与主 AI 注入）', icon: (已休眠.value ? PhSun : PhMoon) as Component, 文本: 已休眠.value ? '唤醒' : '休眠', onClick: 切换休眠状态 },
        { key: 'dead', cls: 静, disabled: updating.value, title: '将该人物标记为已故（停止幕后推演，世界书仅保留已故档案）', 文本: '标记已故', onClick: openDeceasedEditor },
      ]
    : [
        { key: 'edit-dead', cls: 静, disabled: updating.value, title: '编辑该已故人物的死亡时间与死亡原因', 文本: '编辑死因', onClick: openDeceasedEditor },
        { key: 'revive', cls: 静, disabled: updating.value, title: '取消已故标记，恢复在世并重新参与幕后推演', 文本: '恢复在世', onClick: reviveCurrentNpc },
      ];
  return [
    ...项,
    { key: 'love', cls: [静, { 'is-on': 是恋爱对象.value }], disabled: updating.value, title: 是恋爱对象.value ? '取消恋爱对象标记(此后不再折算恋爱事件)' : '标记为恋爱对象(此后每轮幕后更新折算恋爱事件)', icon: PhHeart as Component, weight: 是恋爱对象.value ? 'fill' : 'regular', 文本: 是恋爱对象.value ? '取消恋爱对象' : '标记恋爱对象', onClick: 切换恋爱对象 },
    { key: 'input', cls: 'bf-btn bf-btn-sm', disabled: updating.value, title: '把【引子】填进酒馆输入框', 文本: '写进输入框', onClick: 写进输入框 },
    { key: 'edit', cls: 'bf-btn bf-btn-sm', icon: PhPencilSimple as Component, 文本: '编辑', onClick: startEditNpc },
  ];
});

async function 写进输入框() {
  const 名 = String(toValue(selectedNpc) ?? '').trim();
  const 卡 = toValue(selectedNpcCard);
  if (!名 || !卡) return;
  let 理由 = String(卡[主动交汇键] ?? '').trim();
  if (!理由) {
    理由 = 台账条目.value
      .filter(事务 => 事务.状态 === '进行中' && 事务.内容.trim())
      .map(事务 => ({ 内容: 事务.内容.trim(), 剩: 承诺紧迫度(事务, 剧情时间文本.value).剩余天数 ?? Infinity }))
      .sort((a, b) => a.剩 - b.剩)[0]?.内容
      || '（写点什么让她/他出现在下一幕…）';
  }
  const 文本 = `【引子】${名}：${理由}`.replace(/\p{Cc}+/gu, ' ').trim();
  const 安全 = 文本.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\{(?=\{)/g, '{ ').replace(/\}(?=\})/g, '} ');
  const g = globalThis as Record<string, any>;
  const slash: ((c: string) => Promise<unknown>) | undefined = g.triggerSlash ?? g.TavernHelper?.triggerSlash ?? g.parent?.TavernHelper?.triggerSlash;
  try {
    if (typeof slash === 'function') { await slash(`/setinput ${安全}`); toastSuccess('已写入输入框'); return; }
  } catch { /* 回退剪贴板 */ }
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(文本); toastSuccess('已复制到剪贴板'); } } catch { /* 静默 */ }
}

const 已故档案行 = computed(() => {
  const 卡 = toValue(selectedNpcCard);
  return [
    { 标签: '名字', 值: selectedNpc.value || '' },
    { 标签: '介绍', 值: String(卡?.['身份锚点'] ?? '').trim() || String(卡?.['外貌印象'] ?? '').trim() || '未记录' },
    { 标签: '死亡时间', 值: String(卡?.[死亡时间键] ?? '').trim() || '未知' },
    { 标签: '死亡原因', 值: String(卡?.[死亡原因键] ?? '').trim() || '未记录' },
  ];
});

const 当前侧栏项 = [{ 键: '位置', rows: 1, 长判断: false }, { 键: '当前状态', rows: 2, 长判断: true }] as const;
const 外在置顶字段 = new Set(['衣物/随身物', '伤势/体力']);
const 外在纸条项 = computed(() => [{ 键: '衣物/随身物', 标签: '衣物 / 随身物' }, { 键: '伤势/体力', 标签: '伤势 / 体力' }].filter(项 => !!toValue(selectedNpcCard)?.[项.键]));
const 展示侧记分组 = computed(() =>
  editingNpc.value ? detailFields.value : detailFields.value.map(组 => ({ ...组, 字段: 组.字段.filter(f => !外在置顶字段.has(f)) })).filter(组 => 组.字段.length > 0),
);

function 装拖动() {
  sortable?.stop();
  sortable = null;
  if (!可拖动.value || !索引列表.value) return;
  sortable = useSortable(索引列表.value, npcEntries, {
    onUpdate: undefined,
    onEnd: (事件: any) => {
      const [从, 到] = [Number(事件?.oldIndex), Number(事件?.newIndex)];
      if (Number.isInteger(从) && Number.isInteger(到) && 从 !== 到) 拖动排序(从, 到);
    },
    delay: 180, delayOnTouchOnly: true, animation: 150, ghostClass: 'bf-dir-item-ghost', chosenClass: 'bf-dir-item-chosen',
  });
}

function 键盘排序(事件: KeyboardEvent, 序号: number) {
  if (!可拖动.value || !事件.altKey || (事件.key !== 'ArrowUp' && 事件.key !== 'ArrowDown')) return;
  const 目标 = 事件.key === 'ArrowUp' ? 序号 - 1 : 序号 + 1;
  if (目标 < 0 || 目标 >= 索引名字.value.length) return;
  事件.preventDefault();
  拖动排序(序号, 目标);
  void nextTick(() => 索引列表.value?.querySelectorAll<HTMLElement>('.bf-dir-item')[目标]?.focus());
}

const 拆日期事件 = (原文: string) => { const m = String(原文 ?? '').match(/^\s*(\d{3,6}-\d{2}-\d{2})\s+(.*)$/); return m ? { 日期: m[1], 正文: m[2] } : { 日期: '—', 正文: String(原文 ?? '') }; };
const 拆人际条目 = (原文: string) => { const m = String(原文 ?? '').match(/^\s*([^：:]+?)\s*[：:]\s*(.*)$/); return m ? { 对象: m[1], 描述: m[2] } : { 对象: '相关', 描述: String(原文 ?? '') }; };
const 拆往事条目 = (原文: string) => { const 拆 = 拆人际条目(原文); const 事 = 拆日期事件(拆.描述); return { 对象: 拆.对象, 日期: 事.日期, 正文: 事.正文 }; };
const 提交新增 = () => { 新增一条事务(); if (!新增事务草稿.value.trim()) 新增展开.value = false; };
const 取消新增 = () => { 新增展开.value = false; 新增事务草稿.value = ''; };
const 回到顶部 = () => { if (profileEl.value) profileEl.value.scrollTop = 0; };

watch([可拖动, 索引列表], 装拖动, { flush: 'post' });
watch(() => deceasedDraft.open, async 开着 => {
  if (开着) {
    已故触发按钮.value = (profileEl.value?.ownerDocument?.activeElement as HTMLElement | null) ?? null;
    await nextTick();
    已故编辑区.value?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled])')?.focus();
  }
  else {
    const 来源 = 已故触发按钮.value;
    已故触发按钮.value = null;
    if (来源?.isConnected) void nextTick(() => 来源.focus());
  }
});
watch(selectedNpc, () => { 展开事务.value = null; 已办展开.value = false; 临时看秘密.value = false; 临时看知情.value = false; nextTick(回到顶部); });
watch(immersiveMode, () => { 临时看秘密.value = false; 临时看知情.value = false; });
onBeforeUnmount(() => { sortable?.stop(); sortable = null; });
onMounted(() => nextTick(回到顶部));
</script>

<style scoped>
.bf-dir-item.is-deceased { opacity: 0.56; }
.bf-dir-item.is-deceased .bf-avatar { filter: grayscale(0.85); }
.bf-dir-deceased { display: inline-block; margin-left: 5px; padding: 0 5px; border-radius: 4px; font-size: 10px; line-height: 1.5; vertical-align: middle; background: var(--bf-surface-2, rgba(127, 127, 127, 0.14)); border: 1px solid var(--bf-control-line); color: var(--bf-muted); }
.bf-chip-deceased { background: var(--bf-surface-2, rgba(127, 127, 127, 0.14)); border: 1px solid var(--bf-control-line); color: var(--bf-muted); }
.bf-deceased-editor, .bf-deceased-archive { margin: 0 0 16px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--bf-control-line); background: var(--bf-surface-2, rgba(127, 127, 127, 0.06)); }
.bf-deceased-editor-head, .bf-deceased-archive-head { margin-bottom: 8px; }
.bf-deceased-editor-title, .bf-deceased-archive-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--bf-ink); }
.bf-deceased-editor-fields, .bf-deceased-field { display: flex; flex-direction: column; gap: 8px; }
.bf-deceased-field { gap: 4px; }
.bf-deceased-editor-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.bf-deceased-archive-grid { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 16px; }
.bf-deceased-archive-row { margin: 0; }
.bf-deceased-archive-row dd { margin: 2px 0 0; font-size: 13px; color: var(--bf-ink); white-space: pre-wrap; word-break: break-word; }
.bf-deceased-archive-note { margin: 10px 0 0; padding-top: 8px; border-top: 1px dashed var(--bf-control-line); font-size: 12px; color: var(--bf-muted); }
</style>
