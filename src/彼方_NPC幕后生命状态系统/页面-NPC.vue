<template>
  <div class="bf-page bf-npc">
    <aside class="bf-directory" aria-label="人物索引">
      <header class="bf-directory-head">
        <span>人物索引</span>
        <span class="bf-directory-count">{{ npcEntries.length }}</span>
      </header>
      <!-- P15：拖动提示。与首页同一句话 —— 两处都是"只影响显示，不改注入"。
           键盘同样能排（Alt+↑/↓），所以提示里两种输入方式都写明（HIG：Write for how people use each device）。 -->
      <p v-if="可拖动" id="bf-npc-sort-hint" class="bf-drag-hint bf-drag-hint-sm">
        拖动或按 Alt+↑/↓ 调整顺序，只影响显示
      </p>
      <div v-if="npcEntries.length === 0" class="bf-empty bf-directory-empty">
        <p class="bf-empty-text">还没有人物</p>
        <p class="bf-empty-hint">
          {{
            autoTrackEnabled
              ? '在总览页添加一个名字，或更新一次让 AI 自动识别。'
              : '「正文新角色自动建档」已关闭，请在总览页手动添加名字。'
          }}
        </p>
      </div>
      <nav v-else ref="索引列表" class="bf-directory-list">
        <button
          v-for="[name, card] in npcEntries"
          :key="name"
          class="bf-dir-item"
          :class="{ active: selectedNpc === name, 'is-deceased': isDeceased(card), 'is-sleeping': !isDeceased(card) && 是休眠(card) }"
          :aria-current="selectedNpc === name ? 'true' : undefined"
          :aria-describedby="可拖动 ? 'bf-npc-sort-hint' : undefined"
          @click="selectedNpc = name"
          @keydown="键盘排序($event, 索引名字.indexOf(name))"
        >
          <span class="bf-avatar bf-avatar-sm" :class="'bf-avatar-tone-' + 头像色号(name)" aria-hidden="true">{{
            name.trim().slice(0, 1) || '?'
          }}</span>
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
          <span
            class="bf-avatar bf-avatar-lg"
            :class="'bf-avatar-tone-' + 头像色号(selectedNpc)"
            aria-hidden="true"
            >{{ selectedNpc?.trim().slice(0, 1) || '?' }}</span
          >
          <div class="bf-profile-id">
            <div class="bf-profile-name-row">
              <h2 class="bf-profile-name">{{ selectedNpc }}</h2>
              <!--
                P19：对主角立场（只显示档名，数字只在 title）。
                ⚠ 恋爱对象 / 没有档名 两种情况都返回 null，所以这里 v-if 一句就够 ——
                   **不许在这里补"未定"占位**（那是噪音：每轮占位置、零信息）。
              -->
              <span
                v-if="立场提示"
                class="bf-stand"
                :title="立场提示.title"
              >立场：{{ 立场提示.文本 }}</span>
              <button
                v-if="selectedNpcCard['身份锚点'] && !editingNpc"
                class="bf-text-btn bf-lock-pill"
                :class="{ 'is-on': 锚点已锁 }"
                :disabled="updating"
                :aria-pressed="锚点已锁"
                :title="锚点已锁 ? '身份锚点已锁定: 幕后模型改不动它(你在编辑里照样能改)。点一下解锁' : '锁定身份锚点: 之后幕后模型不再改写它'"
                @click="切换锚点锁"
              >
                <PhLock v-if="锚点已锁" :size="12" weight="fill" aria-hidden="true" /><PhLockOpen v-else :size="12" weight="regular" aria-hidden="true" />{{ 锚点已锁 ? '锚点已锁' : '锁锚点' }}
              </button>
              <span
                v-if="年龄生日提示"
                class="bf-chip bf-chip-age"
                :class="{ 'is-bday': !!年龄生日提示.提醒 }"
                :title="`出生日期：${selectedNpcCard['出生日期']}`"
              >{{ 年龄生日提示.面板文本 }}</span>
              <span
                v-if="当前已故"
                class="bf-chip bf-chip-deceased"
                title="已故：已停止幕后推演，世界书仅保留已故档案以防剧情遗忘"
              >已故</span>
              <span
                v-else-if="已休眠"
                class="bf-chip bf-chip-sleep"
                title="休眠中：暂停幕后更新、不写入主 AI 世界书、不参与烟火联动"
              >休眠中</span>
              <span
                v-if="!是恋爱对象 && 有恋爱数据"
                class="bf-chip bf-chip-love"
                title="恋爱已暂停（数值与名分保留，重新标记后接着算）"
              >恋爱已暂停</span>
            </div>
            <p class="bf-profile-meta">{{ selectedNpcCard['身份锚点'] || selectedNpcCard['位置'] || '位置未记录' }}</p>
          </div>
        </div>
        <div class="bf-profile-actions">
          <button
            v-if="!editingNpc && !当前已故"
            class="bf-btn bf-btn-sm bf-btn-quiet"
            :class="{ 'is-on': 已休眠 }"
            :disabled="updating"
            :title="
              已休眠
                ? '唤醒该人物（恢复参与幕后更新、世界书注入与烟火联动）'
                : '让该人物进入休眠（保留档案，但暂停幕后更新与主 AI 注入）'
            "
            @click="切换休眠状态"
          >
            <PhSun v-if="已休眠" :size="13" weight="regular" aria-hidden="true" /><PhMoon v-else :size="13" weight="regular" aria-hidden="true" />{{
              已休眠 ? '唤醒' : '休眠'
            }}
          </button>
          <button
            v-if="!editingNpc && !当前已故"
            class="bf-btn bf-btn-sm bf-btn-quiet"
            :disabled="updating"
            title="将该人物标记为已故（停止幕后推演，世界书仅保留已故档案）"
            @click="openDeceasedEditor"
          >
            标记已故
          </button>
          <template v-if="!editingNpc && 当前已故">
            <button
              class="bf-btn bf-btn-sm bf-btn-quiet"
              :disabled="updating"
              title="编辑该已故人物的死亡时间与死亡原因"
              @click="openDeceasedEditor"
            >
              编辑死因
            </button>
            <button
              class="bf-btn bf-btn-sm bf-btn-quiet"
              :disabled="updating"
              title="取消已故标记，恢复在世并重新参与幕后推演"
              @click="reviveCurrentNpc"
            >
              恢复在世
            </button>
          </template>
          <button
            v-if="!editingNpc"
            class="bf-btn bf-btn-sm bf-btn-quiet"
            :class="{ 'is-on': 是恋爱对象 }"
            :disabled="updating"
            :title="
              是恋爱对象
                ? '取消恋爱对象标记(此后不再折算恋爱事件)'
                : '标记为恋爱对象(此后每轮幕后更新折算恋爱事件)'
            "
            @click="切换恋爱对象"
          >
            <PhHeart :size="13" :weight="是恋爱对象 ? 'fill' : 'regular'" aria-hidden="true" />{{
              是恋爱对象 ? '取消恋爱对象' : '标记恋爱对象'
            }}
          </button>
          <button v-if="!editingNpc" class="bf-btn bf-btn-sm" @click="startEditNpc">
            <PhPencilSimple :size="13" weight="regular" aria-hidden="true" />编辑
          </button>
          <template v-else>
            <button class="bf-btn bf-btn-sm bf-btn-primary" @click="saveEditNpc">
              <PhCheck :size="13" weight="bold" aria-hidden="true" />保存
            </button>
            <button class="bf-btn bf-btn-sm" @click="cancelEditNpc">取消</button>
          </template>
        </div>
      </header>

      <!-- 已故编辑器是条件插入的：打开后焦点若留在「标记已故」按钮上，键盘/读屏用户
           不知道多出了这块编辑区（实测它不是 dialog）。所以打开时把焦点搬进第一个输入框，
           关闭时还给触发按钮 —— 标记已故会停止幕后推演、不可逆，不能让人"没看见就点过"。
           （焦点搬移在 openDeceasedEditor / closeDeceasedEditor 里做，这里只负责挂 ref。） -->
      <section v-if="deceasedDraft.open" ref="已故编辑区" class="bf-deceased-editor" aria-label="编辑已故信息" tabindex="-1">
        <div class="bf-deceased-editor-head">
          <span class="bf-deceased-editor-title">{{ 当前已故 ? '编辑已故档案' : '标记为已故' }}</span>
        </div>
        <div class="bf-deceased-editor-fields">
          <label class="bf-deceased-field">
            <span class="bf-field-label">死亡时间</span>
            <input
              v-model="deceasedDraft.time"
              class="bf-input bf-input-sm"
              type="text"
              placeholder="留空默认取当前剧情时间"
              :disabled="updating"
            />
          </label>
          <label class="bf-deceased-field">
            <span class="bf-field-label">死亡原因</span>
            <textarea
              v-model="deceasedDraft.reason"
              class="bf-textarea bf-textarea-sm"
              rows="2"
              placeholder="填写死亡原因或经过"
              :disabled="updating"
            ></textarea>
          </label>
        </div>
        <div class="bf-deceased-editor-actions">
          <button class="bf-btn bf-btn-sm bf-btn-primary" :disabled="updating" @click="submitDeceased">
            <PhCheck :size="13" weight="bold" aria-hidden="true" />确认
          </button>
          <button class="bf-btn bf-btn-sm" :disabled="updating" @click="closeDeceasedEditor">取消</button>
        </div>
      </section>

      <section v-if="当前已故" class="bf-deceased-archive" aria-label="已故档案">
        <header class="bf-deceased-archive-head">
          <h3 class="bf-deceased-archive-title">已故档案</h3>
        </header>
        <dl class="bf-deceased-archive-grid">
          <div class="bf-deceased-archive-row">
            <dt class="bf-field-label">名字</dt>
            <dd>{{ selectedNpc }}</dd>
          </div>
          <div class="bf-deceased-archive-row">
            <dt class="bf-field-label">介绍</dt>
            <dd>{{ 已故介绍 || '未记录' }}</dd>
          </div>
          <div class="bf-deceased-archive-row">
            <dt class="bf-field-label">死亡时间</dt>
            <dd>{{ 已故死亡时间 || '未知' }}</dd>
          </div>
          <div class="bf-deceased-archive-row">
            <dt class="bf-field-label">死亡原因</dt>
            <dd>{{ 已故死亡原因 || '未记录' }}</dd>
          </div>
        </dl>
        <p class="bf-deceased-archive-note">已停止幕后推演，世界书仅保留上述四项以防剧情遗忘</p>
      </section>

      <section class="bf-now" aria-label="当前状态">
        <div class="bf-now-main">
          <span class="bf-field-label">当前在做</span>
          <textarea
            v-if="editingNpc"
            v-model="editDraft['当前在做']"
            class="bf-textarea bf-textarea-sm"
            rows="3"
            aria-label="当前在做"
          ></textarea>
          <p
            v-else
            class="bf-now-doing"
            :class="{ 'is-long': cleanText(selectedNpcCard['当前在做']).length > 44 }"
          >{{ cleanText(selectedNpcCard['当前在做']) || '还没有记录。' }}</p>
        </div>
        <dl class="bf-now-side">
          <div class="bf-now-item">
            <dt class="bf-field-label">位置</dt>
            <dd>
              <textarea
                v-if="editingNpc"
                v-model="editDraft['位置']"
                class="bf-textarea bf-textarea-sm"
                rows="1"
                aria-label="位置"
              ></textarea>
              <template v-else>{{ cleanText(selectedNpcCard['位置']) || '未记录' }}</template>
            </dd>
          </div>
          <div
            class="bf-now-item"
            :class="{ 'is-long': !editingNpc && cleanText(selectedNpcCard['当前状态']).length > 28 }"
          >
            <dt class="bf-field-label">当前状态</dt>
            <dd>
              <textarea
                v-if="editingNpc"
                v-model="editDraft['当前状态']"
                class="bf-textarea bf-textarea-sm"
                rows="2"
                aria-label="当前状态"
              ></textarea>
              <template v-else>{{ cleanText(selectedNpcCard['当前状态']) || '未记录' }}</template>
            </dd>
          </div>
        </dl>
        <p v-if="生活状态条目.length" class="bf-now-life">
          <span v-for="条 in 生活状态条目" :key="条.类" class="bf-now-life-item">
            <b class="bf-now-life-label">{{ 条.类 }}</b> {{ 条.时间 }}<template v-if="条.距今"> · {{ 条.距今 }}</template>
          </span>
        </p>
        <p v-else-if="selectedNpcCard['生活状态']" class="bf-now-life">{{ cleanText(selectedNpcCard['生活状态']) }}</p>
      </section>

      <section class="bf-ledger" aria-labelledby="bf-ledger-title">
        <header class="bf-section-head">
          <h3 id="bf-ledger-title">未了之事</h3>
          <span class="bf-block-aside">进行中 {{ 进行中数 }} / 上限 {{ 台账上限 }}</span>
        </header>

        <p v-if="台账条目.length === 0" class="bf-ledger-empty">账上还没有事情。</p>
        <p v-else-if="可见台账.length === 0" class="bf-ledger-empty">没有进行中的事。</p>
        <ul v-else class="bf-ledger-list">
          <li v-for="事务 in 可见台账" :key="事务.编号" class="bf-ledger-item" :class="'is-' + 状态类(事务.状态)">
            <button
              class="bf-check"
              :class="{ checked: 事务.状态 === '已完成' }"
              :disabled="updating"
              :aria-label="事务.状态 === '已完成' ? `把 ${事务.编号} 重新标为进行中` : `把 ${事务.编号} 标为已完成`"
              :aria-pressed="事务.状态 === '已完成'"
              @click="改事务(事务, 事务.状态 === '已完成' ? '进行中' : '已完成')"
            >
              <span class="bf-check-box" aria-hidden="true">
                <PhCheck v-if="事务.状态 === '已完成'" :size="11" weight="bold" />
                <span v-else-if="事务.状态 === '已作废'" class="bf-check-dash"></span>
              </span>
            </button>

            <div class="bf-ledger-main">
              <div class="bf-ledger-line">
                <span class="bf-ledger-text">{{ 事务.内容 }}</span>
                <time v-if="事务.时间" class="bf-ledger-time">{{ 事务.时间 }}</time>
                <button
                  class="bf-text-btn bf-ledger-edit"
                  :aria-expanded="展开事务 === 事务.编号"
                  :aria-label="`修改 ${事务.编号} 的状态或结果`"
                  @click="展开事务 = 展开事务 === 事务.编号 ? null : 事务.编号"
                >
                  {{ 展开事务 === 事务.编号 ? '收起' : '修改' }}
                </button>
              </div>
              <p v-if="事务.依据" class="bf-ledger-result-text bf-ledger-source" :title="事务.依据">原话：{{ 事务.依据 }}</p>
              <p v-if="事务.结果" class="bf-ledger-result-text">
                结果：{{ 事务.结果 }}<template v-if="事务.完成方式 === '幕后'">（幕后）</template>
              </p>

              <div v-if="展开事务 === 事务.编号" class="bf-ledger-editor">
                <input
                  v-model="结果草稿[事务.编号]"
                  class="bf-input bf-input-sm"
                  :placeholder="事务.结果 ? '改写结果 / 作废原因' : '结果 / 作废原因'"
                  :aria-label="`${事务.编号} 的结果或作废原因`"
                  :disabled="updating"
                />
                <div class="bf-state-group" role="group" :aria-label="`修改 ${事务.编号} 的状态`">
                  <button
                    v-for="状态 in 台账状态表"
                    :key="状态"
                    class="bf-state-btn"
                    :class="{ active: 事务.状态 === 状态 }"
                    :disabled="updating"
                    :aria-pressed="事务.状态 === 状态"
                    :title="`把 ${事务.编号} 标记为${状态}`"
                    @click="改事务(事务, 状态)"
                  >
                    {{ 状态 }}
                  </button>
                </div>
              </div>
            </div>
          </li>
        </ul>
        <button
          v-if="已了结数 > 0"
          type="button"
          class="bf-text-btn bf-ledger-fold"
          :aria-expanded="已办展开"
          @click="已办展开 = !已办展开"
        >
          {{ 已办展开 ? '收起已了结的事' : `已了结 ${已了结数} 件，展开查看` }}
        </button>

        <div class="bf-ledger-add">
          <button v-if="!新增展开" class="bf-text-btn" @click="新增展开 = true">+ 新增事务</button>
          <template v-else>
            <input
              v-model="新增事务草稿"
              class="bf-input bf-input-sm"
              placeholder="要做什么"
              aria-label="新增一条事务"
              :disabled="updating"
              @keyup.enter="提交新增"
            />
            <button
              class="bf-btn bf-btn-sm"
              :disabled="updating || !新增事务草稿.trim()"
              title="新增一条事务（内容写下即冻结）"
              @click="提交新增"
            >
              添加
            </button>
            <button class="bf-text-btn" @click="取消新增">取消</button>
          </template>
        </div>
      </section>

      <section v-if="!editingNpc && 立场提示" class="bf-block" aria-labelledby="bf-stand-title">
        <header class="bf-section-head">
          <h3 id="bf-stand-title">对主角立场</h3>
          <span class="bf-block-aside" :title="立场提示.title">当前 <b>{{ 立场提示.文本 }}</b></span>
        </header>
        <div class="bf-stand-bar-wrap" :title="立场提示.title">
          <div class="bf-scale bf-scale-stand" role="img" :aria-label="`对主角立场 ${立场提示.文本}`">
            <span
              v-for="(档, 序) in 立场档名们"
              :key="档"
              class="bf-scale-step"
              :class="{
                'is-now': 序 === 当前立场档序,
                'is-neg': 序 === 当前立场档序 && 立场是负端档(档),
                'is-past': 当前立场档序 >= 0 && 序 < 当前立场档序,
              }"
            >
              <i></i><b>{{ 档 }}</b>
            </span>
          </div>
          <p class="bf-stand-sub">非恋爱人物单轴距离 · 超过 {{ 立场衰减起算天数 }} 天未互动会缓慢向「路人」回落，悬停可查看机械数值。</p>
        </div>
      </section>

      <RelationBody v-if="!editingNpc" :card="selectedNpcCard" :剧情时间="剧情时间文本" />

      <section class="bf-notes" aria-labelledby="bf-notes-title">
        <header class="bf-section-head">
          <h3 id="bf-notes-title">人物侧记</h3>
        </header>
        <p v-if="detailFields.length === 0" class="bf-hint">还没有可展示的侧记。</p>
        <dl v-if="!editingNpc && (selectedNpcCard['衣物/随身物'] || selectedNpcCard['伤势/体力'])" class="bf-appear-strip">
          <div v-if="selectedNpcCard['衣物/随身物']" class="bf-appear-cell">
            <dt :title="字段说明表['衣物/随身物'] || '衣物/随身物'">衣物 / 随身物</dt>
            <dd>{{ cleanText(selectedNpcCard['衣物/随身物']) }}</dd>
          </div>
          <div v-if="selectedNpcCard['伤势/体力']" class="bf-appear-cell">
            <dt :title="字段说明表['伤势/体力'] || '伤势/体力'">伤势 / 体力</dt>
            <dd>{{ cleanText(selectedNpcCard['伤势/体力']) }}</dd>
          </div>
        </dl>
        <template v-for="组 in 展示侧记分组" :key="组.key">
          <h4 class="bf-notes-group">{{ 组.标题 }}</h4>
          <dl class="bf-notes-grid">
            <div
              v-for="field in 组.字段"
              :key="field"
              class="bf-note"
              :class="{
                'is-wide': 列表字段.includes(field),
                'is-secret': !editingNpc && field === '藏起来的打算',
                'is-timeline': !editingNpc && field === '近期关键事件',
                'is-rel': !editingNpc && field === '人际关系',
                'is-know': !editingNpc && field === '知情',
              }"
            >
              <dt v-if="editingNpc || field !== '往事'" :title="字段说明表[field] || field">
                <PhEyeSlash v-if="!editingNpc && field === '藏起来的打算'" :size="12" weight="regular" aria-hidden="true" />
                <span>{{ field }}</span>
                <span v-if="!editingNpc && field === '藏起来的打算'" class="bf-chip bf-chip-secret">仅幕后可见 · 不注入主 AI</span>
              </dt>
              <dd>
                <!-- 受控字段按 字段控件表 的 type 渲染(附表 B / R9): 词表与区间都来自数据源, 不在这里手抄 -->
                <template v-if="editingNpc && 字段控件表[field]">
                  <!-- 下拉 -->
                  <select
                    v-if="字段控件表[field].type === 'select'"
                    v-model="editDraft[field]"
                    class="bf-select bf-select-sm"
                    :aria-label="field"
                  >
                    <option value="">{{ 字段控件表[field].空值文案 }}</option>
                    <option v-for="选项 in 字段控件表[field].选项" :key="选项" :value="选项">{{ 选项 }}</option>
                  </select>
                  <!-- 数字框: 空 = 未结算, 不写 0 -->
                  <input
                    v-else-if="字段控件表[field].type === 'number'"
                    v-model="editDraft[field]"
                    class="bf-input bf-input-sm"
                    type="number"
                    :min="字段控件表[field].min"
                    :max="字段控件表[field].max"
                    :step="字段控件表[field].step"
                    :aria-label="field"
                  />
                  <!-- 胶囊多选(恋爱标签): 满上限后未选中的置灰 -->
                  <div
                    v-else-if="字段控件表[field].type === 'tags'"
                    class="bf-tag-picker"
                    role="group"
                    :aria-label="field"
                  >
                    <button
                      v-for="词 in 字段控件表[field].词表"
                      :key="词"
                      type="button"
                      class="bf-chip bf-chip-pick"
                      :class="{ 'is-on': 草稿标签.includes(词) }"
                      :disabled="!草稿标签.includes(词) && 草稿标签.length >= 字段控件表[field].上限"
                      :aria-pressed="草稿标签.includes(词)"
                      @click="切换标签(词)"
                    >
                      {{ 词 }}
                    </button>
                  </div>
                  <!-- 出生日期等单行文本控件 -->
                  <input
                    v-else-if="字段控件表[field].type === 'input'"
                    v-model="editDraft[field]"
                    class="bf-input bf-input-sm"
                    :placeholder="字段控件表[field].placeholder"
                    :aria-label="field"
                  />
                  <!-- 日期: 保持文本(R3), 保留时刻 -->
                  <input
                    v-else-if="字段控件表[field].type === 'date'"
                    v-model="editDraft[field]"
                    class="bf-input bf-input-sm"
                    placeholder="YYYY-MM-DD HH:mm"
                    :aria-label="field"
                  />
                  <!-- 生理周期(R5): 阶段下拉 + 明细输入, `/NN` 只读 -->
                  <div v-else-if="字段控件表[field].type === 'cycle'" class="bf-split-row">
                    <select
                      class="bf-select bf-select-sm"
                      :value="生理阶段"
                      aria-label="生理阶段"
                      @change="设生理阶段(($event.target as HTMLSelectElement).value)"
                    >
                      <option value="">（未记录阶段）</option>
                      <option v-for="阶段名 in 生理阶段选项" :key="阶段名" :value="阶段名">{{ 阶段名 }}</option>
                    </select>
                    <input
                      class="bf-input bf-input-sm"
                      :value="生理明细"
                      placeholder="Day 12/28 或 孕 16周+3天"
                      aria-label="生理明细"
                      @input="设生理明细(($event.target as HTMLInputElement).value)"
                    />
                    <span v-if="周期长度" class="bf-readonly" title="周期长度是彼方锁定值，不可手改">
                      /{{ 周期长度 }}
                    </span>
                  </div>
                  <textarea
                    v-else
                    v-model="editDraft[field]"
                    class="bf-textarea bf-textarea-sm"
                    rows="2"
                    :aria-label="field"
                  ></textarea>
                  <!-- 规范提示(A14): 11.5px 灰字, 让玩家知道为什么不能随便填 -->
                  <p class="bf-field-hint">{{ 字段控件表[field].提示 }}</p>
                </template>
                <!-- 生活状态(R4): 三项拆开展示 + 整份回写(不承诺按类目合并) -->
                <div v-else-if="editingNpc && field === '生活状态'" class="bf-split-col">
                  <label v-for="类目 in 生活状态类目" :key="类目" class="bf-split-row">
                    <span class="bf-split-label">{{ 类目 }}</span>
                    <input
                      class="bf-input bf-input-sm"
                      :value="生活状态项[类目]"
                      :placeholder="`${类目}的时间与事件`"
                      :aria-label="`生活状态 - ${类目}`"
                      @input="设生活状态项(类目, ($event.target as HTMLInputElement).value)"
                    />
                  </label>
                  <p class="bf-field-hint">三项拼成「吃饭(…); 洗漱(…); 睡眠(…)」整份写回；空项不写进串。</p>
                </div>
                <!-- 近期关键事件(R4): 三条拆开 + 按「；」拼回 -->
                <div v-else-if="editingNpc && field === '近期关键事件'" class="bf-split-col">
                  <label v-for="序号 in 近期事件上限" :key="序号" class="bf-split-row">
                    <span class="bf-split-label">{{ 序号 }}</span>
                    <input
                      class="bf-input bf-input-sm"
                      :value="近期事件项[序号 - 1]"
                      :placeholder="`第 ${序号} 条（留空 = 该条不存在）`"
                      :aria-label="`近期关键事件 第 ${序号} 条`"
                      @input="设近期事件项(序号 - 1, ($event.target as HTMLInputElement).value)"
                    />
                  </label>
                  <p class="bf-field-hint">最多 3 条，按「；」拼回；清空某条即删该条。</p>
                </div>
                <textarea
                  v-else-if="editingNpc"
                  v-model="editDraft[field]"
                  class="bf-textarea bf-textarea-sm"
                  rows="2"
                  :aria-label="field"
                ></textarea>
                <!-- B: 往事档案默认折叠成一行, 展开按对象+日期结构化展示 -->
                <details v-else-if="field === '往事'" class="bf-past-fold">
                  <summary>
                    <span class="bf-past-sum-left">
                      <b>往事档案</b>
                      <span class="bf-past-sum-count">{{ 列表项(field).length }} 条 · 长期记忆（仅幕后模型读取）</span>
                    </span>
                    <span class="bf-past-sum-toggle">
                      <span class="txt-open">展开查看</span>
                      <span class="txt-close">收起</span>
                    </span>
                  </summary>
                  <ul class="bf-past-list">
                    <li v-for="(条, 序) in 列表项(field)" :key="序">
                      <span class="bf-past-who">{{ 拆往事条目(条).对象 }}</span>
                      <span class="bf-past-date">{{ 拆往事条目(条).日期 }}</span>
                      <span class="bf-past-text">{{ 拆往事条目(条).正文 }}</span>
                    </li>
                  </ul>
                </details>
                <!-- A: 列表字段逐条结构化展示(近期关键事件时间轴 / 人际关系词头 / 知情分层) -->
                <ul v-else-if="列表字段.includes(field)" class="bf-note-list">
                  <li v-for="(条, 序) in 列表项(field)" :key="序">
                    <template v-if="field === '近期关键事件'">
                      <span class="bf-tl-date">{{ 拆日期事件(条).日期 }}</span>
                      <span class="bf-tl-rail" aria-hidden="true"><i></i></span>
                      <span class="bf-tl-text">{{ 拆日期事件(条).正文 }}</span>
                    </template>
                    <template v-else-if="field === '人际关系'">
                      <span class="bf-rel-who">{{ 拆人际条目(条).对象 }}</span>
                      <span class="bf-rel-desc">{{ 拆人际条目(条).描述 }}</span>
                    </template>
                    <template v-else-if="field === '知情' && 知情展示(条).状态">
                      <div class="bf-know-top">
                        <span class="bf-know-topic">{{ 知情展示(条).事 }}</span>
                        <span class="bf-know" :class="{ 'is-sensed': 知情展示(条).状态 === '察觉', 'is-unknown': 知情展示(条).状态 === '不知道' }">{{ 知情展示(条).状态 }}</span>
                      </div>
                      <span v-if="知情展示(条).括注" class="bf-know-note">{{ 知情展示(条).括注 }}</span>
                    </template>
                    <template v-else>{{ 条 }}</template>
                  </li>
                </ul>
                <template v-else>{{ cleanText(selectedNpcCard[field]) }}</template>
              </dd>
            </div>
          </dl>
        </template>
      </section>
    </article>

    <div v-else class="bf-empty bf-profile-empty">
      <p class="bf-empty-text">从左侧选择一个人物</p>
      <p class="bf-empty-hint">角色卡里的状态、事务和侧记都会显示在这里。</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useSortable } from '@vueuse/integrations/useSortable';
import { PhCheck, PhEyeSlash, PhHeart, PhLock, PhLockOpen, PhMoon, PhPencilSimple, PhSun } from '@phosphor-icons/vue';
import { useNPC面板 } from './NPC面板';
import RelationBody from './页面-关系身体.vue';
import { 台账上限 } from './事务台账';
import { 拆分生活状态 } from './生活状态';
import { 位置简写表 } from './位置简写';
import { 是休眠, 死亡原因键, 死亡时间键 } from './卡字段';
import { 计算年龄与生日 } from './出生日期';
// ⚠ P19（2026-11-26）：立场显示走 `立场规则.渲染立场_面板` —— 它内部复用注入侧的
//    `渲染立场`，所以面板看到的档名与主 AI 看到的**逐字相同**
import { 渲染立场_面板, 立场档名们, 立场档键, 立场是负端档, 立场衰减起算天数 } from './立场规则';

const {
  npcEntries, autoTrackEnabled, selectedNpc, selectedNpcCard, data, 头像色号,
  editingNpc, 是恋爱对象, 有恋爱数据, 切换恋爱对象, 锚点已锁, 切换锚点锁, 已休眠, 切换休眠状态, isDeceased, deceasedDraft, openDeceasedEditor, closeDeceasedEditor, submitDeceased, reviveCurrentNpc, startEditNpc, saveEditNpc, cancelEditNpc, updating,
  cleanText, editDraft, 台账条目, 状态类, 结果草稿, 台账状态表, 改事务,
  新增事务草稿, 新增一条事务, detailFields, 字段说明表, 列表字段, 列表项, 知情展示,
  字段控件表, 切换标签, 草稿标签,
  生活状态项, 设生活状态项, 生活状态类目, 近期事件项, 设近期事件项, 近期事件上限,
  生理阶段, 生理明细, 周期长度, 设生理阶段, 设生理明细, 生理阶段选项,
  拖动排序, 可拖动,
} = useNPC面板();

// ── 拖动排序（P15，2026-11-26）───────────────────────────────────────────────
//
// 与 `页面-仪表盘.vue` 同一套做法（那边写了为什么用 sortablejs、为什么用 onEnd
// 而不是默认 onUpdate），这里不重复理由，只说这一页独有的两点：
//
//  ① 这一列的每一项是 `<button>`（点一下切换选中）—— sortablejs 会拦 pointerdown，
//     所以必须靠 `delay`（180ms 长按）区分"点击"与"拖动"，否则**点人就不选他了**。
//  ② `selectedNpc` 与列表顺序无关（按名字记的），所以拖动不会改变"谁被选中"。
const 索引列表 = ref<HTMLElement | null>(null);
let sortable: ReturnType<typeof useSortable> | null = null;

/**
 * 键盘排序要的是"这一项现在排第几"。模板的 v-for 头部写的是 `[name, card] in npcEntries`
 * （两条既有判据按字面形态钉住这个写法：`bifang-1122-面板修整` 要求出现 `简写位置[name]`
 *  与 `card['位置']`；`bifang-panel-contract` 的名字解析器只认 `x in xs` / `(a, b) in xs` / `[a, b] in xs`），
 * 所以拿不到 v-for 的 index —— 改成按名字查。
 */
const 索引名字 = computed(() => npcEntries.value.map(([名]) => 名));

function 装拖动() {
  sortable?.stop();
  sortable = null;
  if (!可拖动.value || !索引列表.value)
    return;
  sortable = useSortable(索引列表.value, npcEntries, {
    onUpdate: undefined,
    onEnd: (事件: any) => {
      const 从 = Number(事件?.oldIndex);
      const 到 = Number(事件?.newIndex);
      if (!Number.isInteger(从) || !Number.isInteger(到) || 从 === 到)
        return;
      拖动排序(从, 到);
    },
    delay: 180,
    delayOnTouchOnly: true,
    animation: 150,
    ghostClass: 'bf-dir-item-ghost',
    chosenClass: 'bf-dir-item-chosen',
  });
}

watch(可拖动, 装拖动, { flush: 'post' });
watch(索引列表, 装拖动, { flush: 'post' });
onBeforeUnmount(() => {
  sortable?.stop();
  sortable = null;
});

// ── 已故编辑器的焦点引导（可达性，2026-12-05）─────────────────────────────────
//
// 这块编辑区是 v-if 条件插入的：打开后焦点仍停在「标记已故 / 编辑死因」按钮上，
// 键盘与读屏用户不知道多出了一块表单。标记已故会**停止幕后推演**（不可逆），
// 所以必须把焦点搬进去，关闭时还回触发按钮。
//
// ⚠ 焦点逻辑放在**页面层**而不是 `NPC面板.ts`：`deceasedDraft.open = false` 在那边有
//   四个调用点（提交 / 恢复在世 / 取消 / 换人），搬进面板层就得在四处各写一遍归位。
//   页面层只盯 `deceasedDraft.open` 这一个状态，四个入口一次覆盖。
const 已故编辑区 = ref<HTMLElement | null>(null);
const 已故触发按钮 = ref<HTMLElement | null>(null);

watch(() => deceasedDraft.open, async 开着 => {
  if (开着) {
    已故触发按钮.value = (profileEl.value?.ownerDocument?.activeElement as HTMLElement | null) ?? null;
    await nextTick();
    已故编辑区.value?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled])')?.focus();
  }
  else {
    const 来源 = 已故触发按钮.value;
    已故触发按钮.value = null;
    // 换人/提交后触发按钮可能已不在 DOM（如「标记已故」在已故态会换成「编辑死因」）——
    // 那就不强行还焦点，交给用户从当前焦点继续。
    if (来源?.isConnected) void nextTick(() => 来源.focus());
  }
});

// ── 键盘排序（可达性，2026-12-05）─────────────────────────────────────────────
//
// 拖动只对指针成立：键盘用户没法改顺序，读屏也听不出"这一列可排序"。
// Alt+↑/↓ 走的是**同一条** `拖动排序`（不另写一份规则），搬完后焦点跟着被挪的那一项走，
// 否则键盘用户每搬一次就丢焦点、又得从头 Tab 回来。
function 键盘排序(事件: KeyboardEvent, 序号: number) {
  if (!可拖动.value || !事件.altKey || (事件.key !== 'ArrowUp' && 事件.key !== 'ArrowDown'))
    return;
  const 目标 = 事件.key === 'ArrowUp' ? 序号 - 1 : 序号 + 1;
  if (目标 < 0 || 目标 >= 索引名字.value.length)
    return;
  事件.preventDefault();
  拖动排序(序号, 目标);
  void nextTick(() => {
    索引列表.value?.querySelectorAll<HTMLElement>('.bf-dir-item')[目标]?.focus();
  });
}

const 进行中数 = computed(() => 台账条目.value.filter(事务 => 事务.状态 === '进行中').length);
/** 生活状态: 拆成"类目 + 时刻 + 距今"三条, 不再把整串摊成一行; 剧情时间用来算"约 N 小时前" */
const 生活状态条目 = computed(() => 拆分生活状态(
  toValue(selectedNpcCard)?.['生活状态'],
  String(toValue(data)?.['剧情时间'] ?? ''),
));
/** 当前剧情时间（给 RelationBody 算"今天还能涨多少"用）。
 *  抽成 computed 而不是在模板里写 `toValue(...)` —— `toValue` 是 script 里的自动导入，
 *  模板作用域里没有它（第一版写成模板表达式，vue-tsc 报 TS2339）。 */
const 剧情时间文本 = computed(() => String(toValue(data)?.['剧情时间'] ?? ''));
/** 当前选中人物的已故状态与档案字段（零截断） */
const 当前已故 = computed(() => isDeceased(toValue(selectedNpcCard)));
const 已故介绍 = computed(() => {
  const 卡 = toValue(selectedNpcCard);
  return String(卡?.['身份锚点'] ?? '').trim() || String(卡?.['外貌印象'] ?? '').trim();
});
const 已故死亡时间 = computed(() => String(toValue(selectedNpcCard)?.[死亡时间键] ?? '').trim());
const 已故死亡原因 = computed(() => String(toValue(selectedNpcCard)?.[死亡原因键] ?? '').trim());
/** 按出生日期与当前剧情时间实时推算周岁和生日提醒 */
const 年龄生日提示 = computed(() => 计算年龄与生日(toValue(selectedNpcCard)?.['出生日期'], 剧情时间文本.value));
const profileEl = ref<HTMLElement | null>(null);
const 展开事务 = ref<string | null>(null);
const 新增展开 = ref(false);
/** 已了结(已完成/已作废)默认收起(2026-11-22 真机: 一个人 1 件进行中 + 7 件已办, 要往下滚约 450px 才看得到关系) */
const 已办展开 = ref(false);
const 已了结数 = computed(() => 台账条目.value.length - 进行中数.value);
const 可见台账 = computed(() => (已办展开.value ? 台账条目.value : 台账条目.value.filter(事务 => 事务.状态 === '进行中')));
/** 人物索引里的位置去掉所有人共有的开头(完整位置在悬停提示里) */
const 简写位置 = computed(() => 位置简写表(Object.fromEntries(npcEntries.value.map(([名, 卡]) => [名, 卡?.['位置']]))));

/**
 * P19：当前选中的人的「对主角立场」（`null` = 不显示）。
 *
 * ⚠ **三件事都在 `立场规则.渲染立场_面板` 里**，这里只把闸传进去：
 *   ① 恋爱对象 → 不显示（用 `是恋爱对象`，即 `NPC面板` 里那个 computed ——
 *      它来自 `卡字段.是恋爱对象` **唯一构造点**，UI 里不许另写判断）
 *   ② 没有 `立场档` → 不显示（**连"未定"都不写**）
 *   ③ 数字只进 `title`
 *
 * ⚠ `剧情时间` 用 `data.剧情时间`（与注入侧同源），不用 `Date.now()`。
 */
const 立场提示 = computed(() => 渲染立场_面板(
  toValue(selectedNpcCard),
  String(toValue(data)?.['剧情时间'] ?? ''),
  是恋爱对象.value,
));
const 当前立场档序 = computed(() => 立场档名们.indexOf(String(toValue(selectedNpcCard)?.[立场档键] ?? '').trim()));

/** 只读态下「衣物/随身物」「伤势/体力」已置顶展示成 .bf-appear-strip 纸条, 下方分组不重复 */
const 外在置顶字段 = new Set(['衣物/随身物', '伤势/体力']);
const 展示侧记分组 = computed(() => {
  if (editingNpc.value)
    return detailFields.value;
  return detailFields.value
    .map(组 => ({ ...组, 字段: 组.字段.filter(f => !外在置顶字段.has(f)) }))
    .filter(组 => 组.字段.length > 0);
});

function 拆日期事件(原文: string): { 日期: string; 正文: string } {
  const m = String(原文 ?? '').match(/^\s*(\d{4}-\d{2}-\d{2})\s+(.*)$/);
  return m ? { 日期: m[1], 正文: m[2] } : { 日期: '—', 正文: String(原文 ?? '') };
}
function 拆人际条目(原文: string): { 对象: string; 描述: string } {
  const m = String(原文 ?? '').match(/^\s*([^：:]+?)\s*[：:]\s*(.*)$/);
  return m ? { 对象: m[1], 描述: m[2] } : { 对象: '相关', 描述: String(原文 ?? '') };
}
function 拆往事条目(原文: string): { 对象: string; 日期: string; 正文: string } {
  const 拆 = 拆人际条目(原文);
  const 事 = 拆日期事件(拆.描述);
  return { 对象: 拆.对象, 日期: 事.日期, 正文: 事.正文 };
}

function 提交新增(): void {
  新增一条事务();
  if (!新增事务草稿.value.trim()) 新增展开.value = false;
}
function 取消新增(): void {
  新增展开.value = false;
  新增事务草稿.value = '';
}

function 回到顶部(): void {
  if (profileEl.value) profileEl.value.scrollTop = 0;
}
watch(selectedNpc, () => {
  展开事务.value = null;
  已办展开.value = false;
  nextTick(回到顶部);
});
onMounted(() => nextTick(回到顶部));
</script>

<style scoped>
.bf-dir-item.is-deceased {
  opacity: 0.56;
}
.bf-dir-item.is-deceased .bf-avatar {
  filter: grayscale(0.85);
}
.bf-dir-deceased {
  display: inline-block;
  margin-left: 5px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10px;
  line-height: 1.5;
  vertical-align: middle;
  background: var(--bf-surface-2, rgba(127, 127, 127, 0.14));
  border: 1px solid var(--bf-control-line);
  color: var(--bf-muted);
}
.bf-chip-deceased {
  background: var(--bf-surface-2, rgba(127, 127, 127, 0.14));
  border: 1px solid var(--bf-control-line);
  color: var(--bf-muted);
}
.bf-deceased-editor,
.bf-deceased-archive {
  margin: 0 0 16px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--bf-control-line);
  background: var(--bf-surface-2, rgba(127, 127, 127, 0.06));
}
.bf-deceased-editor-head,
.bf-deceased-archive-head {
  margin-bottom: 8px;
}
.bf-deceased-editor-title,
.bf-deceased-archive-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--bf-ink);
}
.bf-deceased-editor-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bf-deceased-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.bf-deceased-editor-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.bf-deceased-archive-grid {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px 16px;
}
.bf-deceased-archive-row {
  margin: 0;
}
.bf-deceased-archive-row dd {
  margin: 2px 0 0;
  font-size: 13px;
  color: var(--bf-ink);
  white-space: pre-wrap;
  word-break: break-word;
}
.bf-deceased-archive-note {
  margin: 10px 0 0;
  padding-top: 8px;
  border-top: 1px dashed var(--bf-control-line);
  font-size: 12px;
  color: var(--bf-muted);
}
</style>
