<template>
  <section ref="根节点" class="bf-page bf-page-settings">
    <aside class="bf-set-nav" aria-label="设置分节">
      <div class="bf-set-nav-head">设置分节</div>
      <button v-for="节 in 章节表" :key="节.key" class="bf-set-link" :class="{ active: 当前章节 === 节.key }" :aria-current="当前章节 === 节.key ? 'true' : undefined" :data-节="节.key">
        <b>{{ 节.编号 }} {{ 节.标题 }}</b><span>{{ 节.摘要() }}</span>
      </button>
    </aside>

    <div class="bf-settings">
      <header class="bf-page-head"><div><h2 class="bf-page-title">设置</h2><p class="bf-page-sub">接口、更新、世界书、提示词、标签与备份。改动后自动保存（停止输入约 0.3 秒落盘；「写入世界书」立即生效）。</p></div></header>

      <section class="bf-setting-group" aria-labelledby="bf-set-api">
        <header class="bf-set-head"><span class="bf-set-index" aria-hidden="true">01</span><h3 id="bf-set-api">接口</h3><span class="bf-set-aside bf-mono">{{ settings.接口.模型 || '未选模型' }}</span></header>
        <h4 class="bf-subgroup-title">配置预设</h4>
        <div class="bf-set-row bf-set-row-inline">
          <label class="bf-form-label" for="bf-preset-name">预设名</label>
          <input id="bf-preset-name" v-model="presetName" class="bf-input" placeholder="如 DeepSeek" @keyup.enter="saveApiPreset" />
          <button class="bf-btn bf-btn-sm" @click="saveApiPreset">保存当前</button>
        </div>
        <div v-if="presetNames.length > 0" class="bf-set-row bf-set-row-inline">
          <label class="bf-form-label" for="bf-preset-select">已保存</label>
          <select id="bf-preset-select" v-model="selectedPreset" class="bf-select">
            <option value="">（选择预设加载）</option><option v-for="name in presetNames" :key="name" :value="name">{{ name }}</option>
          </select>
          <button class="bf-btn bf-btn-sm" @click="loadApiPreset">加载</button>
          <button class="bf-btn bf-btn-sm" @click="deleteApiPreset">删除</button>
        </div>
        <p class="bf-hint">把当前接口配置存成一套，换接口时一键切回。</p>

        <h4 class="bf-subgroup-title">连接参数</h4>
        <div class="bf-set-row"><label class="bf-form-label" for="bf-api-url">地址</label><input id="bf-api-url" v-model="settings.接口.地址" class="bf-input bf-mono" placeholder="https://api.example.com/v1" /></div>
        <div class="bf-set-row bf-set-row-inline">
          <label class="bf-form-label" for="bf-api-key">API 密钥</label>
          <input id="bf-api-key" v-model="settings.接口.密钥" class="bf-input bf-mono" :type="showKey ? 'text' : 'password'" placeholder="sk-..." />
          <button type="button" class="bf-btn bf-btn-sm" @click="showKey = !showKey">{{ showKey ? '隐藏' : '显示' }}</button>
        </div>
        <div class="bf-set-row">
          <label class="bf-form-label" for="bf-api-model">模型</label>
          <div class="bf-model-field">
            <input id="bf-api-model" v-model="settings.接口.模型" class="bf-input bf-mono" autocomplete="off" placeholder="选择或直接手填模型名" />
            <button type="button" class="bf-btn bf-btn-sm bf-model-toggle" title="选择模型" :aria-expanded="模型候选开" aria-haspopup="listbox" @click="模型候选开 = !模型候选开">▾</button>
            <div v-if="模型候选开" class="bf-model-mask" @click="模型候选开 = false"></div>
            <ul v-if="模型候选开" class="bf-model-cand" role="listbox" aria-label="模型列表">
              <li v-for="model in modelList" :key="model" role="option" tabindex="0" :aria-selected="model === settings.接口.模型" @click="选模型(model)" @keydown.enter.prevent="选模型(model)" @keydown.space.prevent="选模型(model)">{{ model }}</li>
              <li v-if="!modelList.length" class="bf-model-cand-empty">还没有候选，先点「获取模型列表」，或直接手填模型名</li>
            </ul>
          </div>
        </div>
        <div class="bf-set-actions">
          <button class="bf-btn bf-btn-sm" :disabled="fetchingModels" @click="loadModels">{{ fetchingModels ? '获取中…' : '获取模型列表' }}</button>
          <button class="bf-btn bf-btn-sm" :disabled="testing" @click="testConnection">{{ testing ? '测试中…' : '测试连接' }}</button>
        </div>
        <p class="bf-hint">拉不到列表不代表接口不能用 —— 没有 /models 端点的接口直接手填模型名，再测一次连接。</p>
        <div class="bf-set-pairs">
          <div v-for="项 in 接口数字项" :key="项.id" class="bf-set-row"><label class="bf-form-label" :for="项.id">{{ 项.标签 }}</label><input :id="项.id" v-model.number="settings[项.组][项.键]" class="bf-input bf-set-num" type="number" :min="项.min" :max="项.max" :step="项.step" /></div>
        </div>
        <template v-for="项 in 接口开关项" :key="项.键">
          <label class="bf-switch-row"><span class="bf-switch-copy"><b>{{ 项.标题 }}</b><span>{{ 项.说明 }}</span></span><input :checked="读值(项.组, 项.键)" type="checkbox" class="bf-switch" @change="写值(项.组, 项.键, ($event.target as HTMLInputElement).checked)" /></label>
          <p v-if="项.提示" class="bf-hint">{{ 项.提示 }}</p>
        </template>
      </section>

      <section class="bf-setting-group" aria-labelledby="bf-set-update">
        <header class="bf-set-head"><span class="bf-set-index" aria-hidden="true">02</span><h3 id="bf-set-update">幕后更新</h3><span class="bf-set-aside">每 {{ settings.更新.更新频率 }} 条回复</span></header>
        <label v-for="项 in 更新顶开关" :key="项.键" class="bf-switch-row"><span class="bf-switch-copy"><b>{{ 项.标题 }}</b><span>{{ 项.说明 }}</span></span><input :checked="读值(项.组, 项.键)" type="checkbox" class="bf-switch" @change="写值(项.组, 项.键, ($event.target as HTMLInputElement).checked)" /></label>

        <div class="bf-setting-sub" :class="{ 'is-off': !settings.更新.自动更新 }" :inert="!settings.更新.自动更新">
          <label class="bf-switch-row"><span class="bf-switch-copy"><b>慢一步（不分析最新一层）</b><span>开启后，彼方只分析到倒数第二层——状态永远比正文晚一步，但刚生成、可能被重roll的回复不会影响状态。</span></span><input v-model="settings.更新.慢一步" type="checkbox" class="bf-switch" /></label>
          <p class="bf-hint">只影响自动更新；点「立即更新」时仍然分析到最新一层。</p>
          <div class="bf-set-pairs">
            <div v-for="项 in 更新频次项" :key="项.id" class="bf-set-row"><label class="bf-form-label" :for="项.id">{{ 项.标签 }}</label><input :id="项.id" v-model.number="settings[项.组][项.键]" class="bf-input bf-set-num" type="number" :min="项.min" :max="项.max" /></div>
          </div>
          <p class="bf-hint">每 N 条回复更新一次；更新时读取最近 N 条 AI 回复；自动更新最小字数：低于该字数的 AI 回复跳过自动更新；0 = 不限制，默认 150。</p>
        </div>

        <template v-for="项 in 更新中开关" :key="项.键">
          <label class="bf-switch-row"><span class="bf-switch-copy"><b>{{ 项.标题 }}</b><span>{{ 项.说明 }}</span></span><input :checked="读值(项.组, 项.键)" type="checkbox" class="bf-switch" @change="写值(项.组, 项.键, ($event.target as HTMLInputElement).checked)" /></label>
          <p v-if="项.提示" class="bf-hint">{{ 项.提示 }}</p>
        </template>

        <div class="bf-set-row">
          <span id="bf-set-autonomy-label" class="bf-form-label">幕后自主度</span>
          <div class="bf-seg" role="group" aria-labelledby="bf-set-autonomy-label">
            <button v-for="档 in 幕后自主度表" :key="档" type="button" class="bf-seg-btn" :class="{ active: settings.更新.幕后自主度 === 档 }" :aria-pressed="settings.更新.幕后自主度 === 档" @click="settings.更新.幕后自主度 = 档">{{ 档 }}</button>
          </div>
        </div>
        <p class="bf-hint">静水=守序温和生活流；活水=允许个人尺度不可逆小决定与结账；野生=允许危机失控与提前摊牌。</p>

        <div v-if="settings.更新.双通道隔离" class="bf-setting-sub">
          <div class="bf-set-row">
            <label class="bf-form-label" for="bf-set-offscreen-preset">幕后通道预设（通道 2）</label>
            <select id="bf-set-offscreen-preset" v-model="settings.更新.幕后通道预设" class="bf-select">
              <option value="">（跟随主接口）</option>
              <option v-for="name in presetNames" :key="name" :value="name">{{ name }}（{{ settings.接口预设[name]?.模型 || '未填模型' }}）</option>
              <option v-if="settings.更新.幕后通道预设 && !presetNames.includes(settings.更新.幕后通道预设)" :value="settings.更新.幕后通道预设">{{ settings.更新.幕后通道预设 }}（预设已删除，将回退主接口）</option>
            </select>
          </div>
          <p class="bf-hint">可选：为纯幕后推演（通道 2）单独指定上方 01 已保存的独立预设——既可配更强模型拉高幕后活人感（通道 2 低频触发更省额度），也可配轻量模型省开销；留空则与主接口共用同一模型。</p>
        </div>

        <label class="bf-switch-row"><span class="bf-switch-copy"><b>女性 NPC 生理监测</b><span>维护周期、受孕与结算字段，随状态卡一同注入</span></span><input v-model="settings.更新.生理监测" type="checkbox" class="bf-switch" /></label>
        <div class="bf-set-note"><p class="bf-hint">关掉只是暂停，数据留在卡上；要彻底清掉这些字段才点右边。</p><button class="bf-text-btn bf-text-btn-danger" type="button" @click="确认清空生理数据">清空生理数据</button></div>

        <div v-if="settings.更新.生理监测" class="bf-setting-sub">
          <label class="bf-switch-row"><span class="bf-switch-copy"><b>生理使用独立副接口（并行极窄抽取，支持便宜/本地模型）</b><span>开启并填好副接口地址与模型后，主模型将剥离生理指令段，生理事实由副接口并行抽取并与主结果合流</span></span><input v-model="settings.更新.生理走副接口" type="checkbox" class="bf-switch" /></label>
          <div class="bf-setting-sub" :class="{ 'is-off': !settings.更新.生理走副接口 }" :inert="!settings.更新.生理走副接口">
            <div v-if="presetNames.length > 0" class="bf-set-row bf-set-row-inline">
              <label class="bf-form-label" for="bf-sub-preset-select">快速填充预设</label>
              <select id="bf-sub-preset-select" v-model="selectedSubPreset" class="bf-select"><option value="">（从已保存预设填充）</option><option v-for="name in presetNames" :key="name" :value="name">{{ name }}</option></select>
              <button type="button" class="bf-btn bf-btn-sm" @click="applySubApiPreset">填充</button>
            </div>
            <div class="bf-set-row"><label class="bf-form-label" for="bf-sub-api-url">副接口地址</label><input id="bf-sub-api-url" v-model="settings.副接口.地址" class="bf-input bf-mono" placeholder="http://127.0.0.1:11434/v1" /></div>
            <div class="bf-set-row bf-set-row-inline">
              <label class="bf-form-label" for="bf-sub-api-key">副接口密钥</label>
              <input id="bf-sub-api-key" v-model="settings.副接口.密钥" class="bf-input bf-mono" :type="showSubKey ? 'text' : 'password'" placeholder="本地服务（如 Ollama）可留空" />
              <button type="button" class="bf-btn bf-btn-sm" @click="showSubKey = !showSubKey">{{ showSubKey ? '隐藏' : '显示' }}</button>
            </div>
            <p class="bf-hint">本地服务（如 Ollama）密钥可留空；若开启浏览器直连，本地服务需允许跨域 CORS（例如设置 OLLAMA_ORIGINS=*）。</p>
            <div class="bf-set-row">
              <label class="bf-form-label" for="bf-sub-api-model">副接口模型</label>
              <div class="bf-model-field">
                <input id="bf-sub-api-model" v-model="settings.副接口.模型" class="bf-input bf-mono" autocomplete="off" placeholder="选择或直接手填模型名" />
                <button type="button" class="bf-btn bf-btn-sm bf-model-toggle" title="选择副接口模型" :aria-expanded="副模型候选开" aria-haspopup="listbox" @click="副模型候选开 = !副模型候选开">▾</button>
                <div v-if="副模型候选开" class="bf-model-mask" @click="副模型候选开 = false"></div>
                <ul v-if="副模型候选开" class="bf-model-cand" role="listbox" aria-label="副接口模型列表">
                  <li v-for="model in subModelList" :key="model" role="option" tabindex="0" :aria-selected="model === settings.副接口.模型" @click="选副模型(model)" @keydown.enter.prevent="选副模型(model)" @keydown.space.prevent="选副模型(model)">{{ model }}</li>
                  <li v-if="!subModelList.length" class="bf-model-cand-empty">还没有候选，先点「获取模型」，或直接手填模型名</li>
                </ul>
              </div>
            </div>
            <div class="bf-set-pairs">
              <div class="bf-set-row">
                <span id="bf-sub-direct-label" class="bf-form-label">请求方式</span>
                <div class="bf-seg" role="group" aria-labelledby="bf-sub-direct-label">
                  <button v-for="项 in 副直连选项" :key="项.标签" type="button" class="bf-seg-btn" :class="{ active: settings.副接口.直连 === 项.值 }" :aria-pressed="settings.副接口.直连 === 项.值" @click="settings.副接口.直连 = 项.值">{{ 项.标签 }}</button>
                </div>
              </div>
              <div class="bf-set-row"><label class="bf-form-label" for="bf-sub-timeout">超时秒数</label><input id="bf-sub-timeout" v-model.number="settings.副接口.超时秒数" class="bf-input bf-set-num" type="number" min="10" max="180" /></div>
            </div>
            <div class="bf-set-pairs">
              <div v-for="项 in 副接口数字项" :key="项.id" class="bf-set-row"><label class="bf-form-label" :for="项.id">{{ 项.标签 }}</label><input :id="项.id" v-model.number="settings[项.组][项.键]" class="bf-input bf-set-num" type="number" :min="项.min" :max="项.max" :step="项.step" /></div>
            </div>
            <label class="bf-switch-row"><span class="bf-switch-copy"><b>副接口流式输出</b><span>逐段接收副接口返回的内容</span></span><input v-model="settings.副接口.流式" type="checkbox" class="bf-switch" /></label>
            <p class="bf-hint">超时默认 40s（范围 10~180s）；超时或失败不会阻断主模型更新，主卡仍会按剧情时间本地推进周期。</p>
            <div class="bf-set-actions">
              <button type="button" class="bf-btn bf-btn-sm" :disabled="fetchingSubModels" @click="loadSubModels">{{ fetchingSubModels ? '获取中…' : '获取模型' }}</button>
              <button type="button" class="bf-btn bf-btn-sm" :disabled="testingSub" @click="testSubConnection">{{ testingSub ? '测试中…' : '测试连接' }}</button>
            </div>
          </div>
        </div>

        <label class="bf-switch-row"><span class="bf-switch-copy"><b>决策模型（Gemini Decisions · 可选）</b><span>纯可选增强层：多 Key 轮询（跨插件共享冷却）、前置路由（时间跨度/生理门控/在场三分类/休眠语义唤醒/保密复核）与后置防全知+高冲击复核</span></span><input v-model="settings.决策.启用" type="checkbox" class="bf-switch" /></label>
        <div class="bf-setting-sub" :class="{ 'is-off': !settings.决策.启用 }" :inert="!settings.决策.启用">
          <div class="bf-set-row"><label class="bf-form-label" for="bf-decision-url">决策地址</label><input id="bf-decision-url" v-model="settings.决策.地址" class="bf-input bf-mono" placeholder="https://generativelanguage.googleapis.com/v1beta/decisions" /></div>
          <div class="bf-set-row bf-set-row-inline">
            <span class="bf-form-label">密钥池</span>
            <span class="bf-hint">{{ 决策密钥数 > 0 ? `已配置 ${决策密钥数} 个密钥（轮询均摊 + 429 自动切换）` : '尚未配置密钥（自定义无鉴权反代可留空）' }}</span>
            <button type="button" class="bf-btn bf-btn-sm" @click="showDecisionKey = !showDecisionKey">{{ showDecisionKey ? '隐藏密钥池' : '显示/编辑密钥池' }}</button>
          </div>
          <div v-if="showDecisionKey" class="bf-set-row">
            <label class="bf-field-block">
              <span class="bf-form-label">多 Key 列表</span>
              <textarea v-model="settings.决策.密钥" class="bf-textarea bf-textarea-sm bf-mono" rows="4" placeholder="一行一个 API Key，也支持逗号/分号分隔，# 开头为注释&#10;AIzaSy..."></textarea>
              <span class="bf-hint">已识别 {{ 决策密钥数 }} 个有效密钥（自动去重，轮询均摊额度，遇到 429/401/403 自动冷却并切换下一个）。</span>
            </label>
          </div>
          <div class="bf-set-pairs">
            <div class="bf-set-row"><label class="bf-form-label" for="bf-decision-model">决策模型</label><input id="bf-decision-model" v-model="settings.决策.模型" class="bf-input bf-mono" placeholder="gemini-decision-1 / gemini-decision-2" /></div>
            <div class="bf-set-row"><label class="bf-form-label" for="bf-decision-timeout">超时秒数</label><input id="bf-decision-timeout" v-model.number="settings.决策.超时秒数" class="bf-input bf-set-num" type="number" min="3" max="60" /></div>
          </div>
          <div class="bf-set-actions">
            <button type="button" class="bf-btn bf-btn-sm" :disabled="testingDecision" @click="testDecisionConnection">{{ testingDecision ? '测试中…' : '测试连接' }}</button>
          </div>
          <template v-for="项 in 决策开关项" :key="项.键">
            <label class="bf-switch-row"><span class="bf-switch-copy"><b>{{ 项.标题 }}</b><span>{{ 项.说明 }}</span></span><input :checked="读值(项.组, 项.键)" type="checkbox" class="bf-switch" @change="写值(项.组, 项.键, ($event.target as HTMLInputElement).checked)" /></label>
          </template>
          <div class="bf-set-pairs">
            <div class="bf-set-row">
              <span id="bf-decision-action-label" class="bf-form-label">防全知处置</span>
              <div class="bf-seg" role="group" aria-labelledby="bf-decision-action-label">
                <button v-for="方式 in 防全知处置表" :key="方式" type="button" class="bf-seg-btn" :class="{ active: settings.决策.防全知处置 === 方式 }" :aria-pressed="settings.决策.防全知处置 === 方式" @click="settings.决策.防全知处置 = 方式">{{ 方式 }}</button>
              </div>
            </div>
            <div class="bf-set-row"><label class="bf-form-label" for="bf-decision-threshold">拦截阈值</label><input id="bf-decision-threshold" v-model.number="settings.决策.拦截阈值" class="bf-input bf-set-num" type="number" min="0.5" max="0.98" step="0.02" /></div>
          </div>
          <p class="bf-hint">走 Google 原生 v1beta/decisions REST，通常需在浏览器可访问或反代环境下使用；任何超时、限流或网络故障均静默降级，绝不阻断主更新。</p>
        </div>

        <template v-for="项 in 更新底开关" :key="项.键">
          <label class="bf-switch-row"><span class="bf-switch-copy"><b>{{ 项.标题 }}</b><span>{{ 项.说明 }}</span></span><input :checked="读值(项.组, 项.键)" type="checkbox" class="bf-switch" @change="写值(项.组, 项.键, ($event.target as HTMLInputElement).checked)" /></label>
          <p v-if="项.提示" class="bf-hint">{{ 项.提示 }}</p>
        </template>
        <div class="bf-set-pairs">
          <div v-for="项 in 更新底数字项" :key="项.id" class="bf-set-row"><label class="bf-form-label" :for="项.id">{{ 项.标签 }}</label><input :id="项.id" v-model.number="settings[项.组][项.键]" class="bf-input bf-set-num" type="number" :min="项.min" :max="项.max" /></div>
        </div>
        <p class="bf-hint">失败重试默认 2 次（0 = 不重试）。沉寂自动休眠：连续超过设定楼层且距上次提及至少过设定剧情天数（默认 60 楼约 30 轮对话 + 3 天，0 = 关闭/不限）、非恋爱对象且无进行中承诺的角色自动休眠省上下文；立场达到「交好/亲近」的角色阈值自动翻倍，正文再次提及会自动唤醒。</p>
        <div class="bf-set-row">
          <span id="bf-set-toast-mode-label" class="bf-form-label">提示条</span>
          <div class="bf-seg" role="group" aria-labelledby="bf-set-toast-mode-label">
            <button v-for="档 in 提示条模式列表" :key="档" type="button" class="bf-seg-btn" :class="{ active: settings.更新.提示条模式 === 档 }" :aria-pressed="settings.更新.提示条模式 === 档" @click="settings.更新.提示条模式 = 档">{{ 档 }}</button>
          </div>
        </div>
        <p class="bf-hint">全量=显示全部提示条与更新弹条；精简=仅报错弹出提示条，其余状态改在悬浮球显示；无=不弹任何提示条，含报错在内全部在悬浮球显示。</p>
      </section>

      <section class="bf-setting-group" aria-labelledby="bf-set-worldbook">
        <header class="bf-set-head"><span class="bf-set-index" aria-hidden="true">03</span><h3 id="bf-set-worldbook">世界书</h3><span class="bf-set-aside">{{ settings.更新.世界书写入 }}</span></header>
        <h4 class="bf-subgroup-title">写入 · 把状态存成条目</h4>
        <div class="bf-set-row">
          <span id="bf-set-worldbook-label" class="bf-form-label">目标</span>
          <div class="bf-seg" role="group" aria-labelledby="bf-set-worldbook-label">
            <button v-for="目标 in 世界书写入目标表" :key="目标" class="bf-seg-btn" :class="{ active: settings.更新.世界书写入 === 目标 }" :aria-pressed="settings.更新.世界书写入 === 目标" @click="settings.更新.世界书写入 = 目标">{{ 目标 }}</button>
          </div>
        </div>
        <p class="bf-hint">角色卡主世界书随当前发言者变（群聊里每个成员一本）；聊天世界书一场聊天一本。切换写入目标或关闭写入时，彼方会自动清理另一本或当前目标里的旧条目。</p>
        <h4 class="bf-subgroup-title">读取 · 给彼方接口注入世界书</h4>
        <label class="bf-switch-row"><span class="bf-switch-copy"><b>注入世界书内容</b><span>按酒馆 AI 的方式激活世界书条目</span></span><input v-model="settings.更新.注入世界书" type="checkbox" class="bf-switch" /></label>
        <p class="bf-hint">不读全局世界书，只读当前角色卡与聊天绑定的世界书。</p>
        <div class="bf-set-pairs">
          <label class="bf-field-block"><span class="bf-form-label">常驻注入条目</span><textarea v-model="worldbookAlwaysDraft" class="bf-textarea bf-textarea-sm" rows="3" placeholder="角色名 / 人设条目名，如「苏禾」或「人设」"></textarea><span class="bf-hint">每行一个条目名或关键词，每次都强制注入；匹配不到会静默跳过。</span></label>
          <label class="bf-field-block"><span class="bf-form-label">排除条目</span><textarea v-model="worldbookExcludeDraft" class="bf-textarea bf-textarea-sm" rows="3" placeholder="[mvu_update]"></textarea><span class="bf-hint">每行一条，条目<b>标题或备注里含这些字就排除</b>（不分大小写），不用写全名——填一条 [mvu_update] 就能一次排掉 [mvu_update]1、[mvu_update]2…</span></label>
        </div>
      </section>

      <details class="bf-setting-group bf-set-group">
        <summary class="bf-set-head"><span class="bf-set-index" aria-hidden="true">04</span><h3 id="bf-set-prompt">提示词</h3><span class="bf-set-aside">{{ settings.提示词.自定义段.length }} 段自定义</span></summary>
        <p class="bf-hint">内置提示词固定不动，这里只往它的锚点里插你自己写的段。</p>
        <div class="bf-switch-row"><span class="bf-switch-copy"><b>自定义提示词段</b><span>破限也不再内置 —— 要的话在这里插一段</span></span><button class="bf-btn bf-btn-sm" type="button" @click="添加自定义段">＋ 添加一段</button></div>
        <p v-if="!settings.提示词.自定义段.length" class="bf-hint">还没有自定义段，当前请求就是内置提示词本身（不含破限）。</p>
        <div v-for="(seg, index) in settings.提示词.自定义段" :key="index" class="bf-set-seg-card">
          <div class="bf-form-grid bf-set-seg-grid">
            <label class="bf-field"><span class="bf-form-label">插入位置</span><select v-model="seg.锚点" class="bf-select"><option v-for="锚点 in 锚点选项" :key="锚点" :value="锚点">{{ 锚点 }}</option></select></label>
            <label class="bf-field"><span class="bf-form-label">身份（role）</span><select v-model="seg.role" class="bf-select"><option v-for="r in 角色选项" :key="r" :value="r">{{ r }}</option></select></label>
          </div>
          <textarea v-model="seg.content" class="bf-textarea bf-textarea-sm" rows="4" placeholder="这一段的内容（支持酒馆宏：user / char）"></textarea>
          <div class="bf-set-seg-foot">
            <label class="bf-set-inline-toggle"><input v-model="seg.启用" class="bf-switch" type="checkbox" /><span>启用</span></label>
            <button class="bf-btn bf-btn-sm bf-btn-danger" type="button" @click="删除自定义段(Number(index))">删除这一段</button>
          </div>
        </div>
        <p class="bf-hint">锚点＝消息级位置。插在「任务之前」的规则会被后面的内置段覆盖；想要更强的约束就插在「任务之后」或「最后」。</p>
        <details class="bf-fold bf-set-fold"><summary>发送顺序：五个锚点落在哪</summary><pre class="bf-code bf-set-order">{{ 发送顺序说明 }}</pre></details>
      </details>

      <details class="bf-setting-group bf-set-group">
        <summary class="bf-set-head"><span class="bf-set-index" aria-hidden="true">05</span><h3 id="bf-set-tags">标签过滤</h3><span class="bf-set-aside">{{ settings.标签.模式 }}</span></summary>
        <div class="bf-set-row">
          <span id="bf-tag-mode-label" class="bf-form-label">模式</span>
          <div class="bf-seg" role="group" aria-labelledby="bf-tag-mode-label">
            <button v-for="模式 in 标签模式选项" :key="模式" class="bf-seg-btn" :class="{ active: settings.标签.模式 === 模式 }" :aria-pressed="settings.标签.模式 === 模式" @click="settings.标签.模式 = 模式">{{ 模式 }}</button>
          </div>
        </div>
        <label class="bf-field-block"><span class="bf-form-label">标签 / 正则列表</span><textarea v-model="tagDraft" class="bf-textarea bf-textarea-sm" rows="4" placeholder="aftertalk&#10;thinking&#10;/【系统】[\s\S]*?【\/系统】/g"></textarea></label>
        <p v-if="标签正则错误.length" class="bf-hint bf-text-btn-danger">
          以下正则语法无效（将跳过）：<span v-for="(错, i) in 标签正则错误" :key="错.raw">{{ i > 0 ? '；' : '' }}<code>{{ 错.raw }}</code>（{{ 错.error }}）</span>
        </p>
        <p class="bf-hint">
          <template v-if="settings.标签.模式 === '排除'">一行一条，可混写：直接写标签名（如 thinking，不用尖括号；孤立 &lt;/标签&gt; 只删标签本身），或写正则 <code>/表达式/标志</code>（如 <code>/^【旁白】.*$/gm</code>）删掉命中片段。</template>
          <template v-else>一行一条，可混写：直接写标签名提取块内正文，或写正则 <code>/表达式/标志</code>（有捕获组优先取括号内内容，否则取整段匹配）；全部未命中的楼层保留原文。</template>
        </p>
      </details>

      <details class="bf-setting-group bf-set-group">
        <summary class="bf-set-head"><span class="bf-set-index" aria-hidden="true">06</span><h3 id="bf-set-backup">数据备份</h3><span class="bf-set-aside">状态只存楼层里，删楼就没</span></summary>
        <div class="bf-set-note"><p class="bf-hint">导出复制成一段文本；导入走同一条保存通道（写快照 + 重同步世界书）。大段删楼（/cut）之后靠它恢复。</p><button class="bf-btn bf-btn-sm" type="button" @click="导出数据">导出并复制</button></div>
        <details class="bf-fold bf-set-fold">
          <summary>从文本导入</summary>
          <div class="bf-set-fold-body">
            <textarea v-model="导入文本" class="bf-textarea bf-textarea-sm" rows="4" placeholder='{"备份版本":1,"数据":{…}}'></textarea>
            <div class="bf-actions"><button class="bf-btn bf-btn-sm" type="button" :disabled="!导入文本.trim()" @click="导入数据">导入</button></div>
          </div>
        </details>
      </details>
    </div>
  </section>
</template>

<script setup lang="ts">
import { use设置面板 } from './设置面板';
import { 解析决策密钥池 } from './决策模型';
import { 校验标签规则 } from '../共用/楼层标签过滤';

const {
  settings, showKey, modelList, 模型候选开, 选模型, fetchingModels, testing, loadModels, testConnection,
  showSubKey, subModelList, 副模型候选开, 选副模型, fetchingSubModels, testingSub, loadSubModels, testSubConnection,
  selectedSubPreset, applySubApiPreset,
  showDecisionKey, testingDecision, testDecisionConnection, 防全知处置表,
  presetName, presetNames, selectedPreset, saveApiPreset, loadApiPreset, deleteApiPreset,
  worldbookAlwaysDraft, worldbookExcludeDraft, tagDraft, 世界书写入目标表, 提示条模式列表, 幕后自主度表,
  导出数据, 导入数据, 导入文本, 清空生理数据,
} = use设置面板();
const 决策密钥数 = computed(() => 解析决策密钥池(settings.value.决策?.密钥).length);
const 标签正则错误 = computed(() => 校验标签规则(settings.value.标签?.列表));

type 开关项 = { 组?: string; 键: string; 标题: string; 说明: string; 提示?: string };
type 数字项 = { id: string; 标签: string; 组: string; 键: string; min?: number; max?: number; step?: number };
const 读值 = (组: string | undefined, 键: string) => (组 ? settings.value[组][键] : settings.value[键]);
const 写值 = (组: string | undefined, 键: string, 值: boolean) => { if (组) settings.value[组][键] = 值; else settings.value[键] = 值; };

const 接口数字项: 数字项[] = [
  { id: 'bf-api-temp', 标签: '温度', 组: '接口', 键: '温度', min: 0, max: 2, step: 0.1 },
  { id: 'bf-api-token', 标签: '最大输出 Token', 组: '接口', 键: '最大token', min: 1, max: 131072 },
];
const 副接口数字项: 数字项[] = [
  { id: 'bf-sub-temp', 标签: '温度', 组: '副接口', 键: '温度', min: 0, max: 2, step: 0.1 },
  { id: 'bf-sub-token', 标签: '最大输出 Token', 组: '副接口', 键: '最大token', min: 1, max: 131072 },
];
const 接口开关项: 开关项[] = [
  { 组: '接口', 键: '流式', 标题: '流式输出', 说明: '逐段接收模型返回的内容' },
  { 组: '接口', 键: '直连', 标题: '直连接口', 说明: '由彼方在浏览器里直接请求，需要接口允许跨域', 提示: '关：酒馆服务器转发，无跨域问题。开：浏览器直连，预设、世界书与其他扩展都碰不到请求体。' },
];
const 更新顶开关: 开关项[] = [
  { 键: '启用幕后', 标题: '启用幕后系统', 说明: '关闭后不再调用 AI 更新或注入，已有状态数据保留' },
  { 组: '更新', 键: '自动更新', 标题: 'AI 回复后自动更新', 说明: '按照设定的频率读取最近剧情' },
];
const 更新频次项: 数字项[] = [
  { id: 'bf-update-freq', 标签: '更新频率', 组: '更新', 键: '更新频率', min: 1 },
  { id: 'bf-update-read', 标签: '读取回复数', 组: '更新', 键: '读取最近回复数', min: 1, max: 20 },
  { id: 'bf-update-min-chars', 标签: '自动更新最小字数', 组: '更新', 键: '自动更新最小字数', min: 0, max: 5000 },
];
const 更新中开关: 开关项[] = [
  { 组: '更新', 键: '双通道隔离', 标题: '双通道物理隔离（在场速算 + 幕后隔绝正文）', 说明: '开启后未出场角色物理不可见本轮正文与玩家输入，天然防全知且短跨度自动节流省额度；关闭则回退单通道' },
  { 组: '更新', 键: '自动建档', 标题: '正文新角色自动建档', 说明: '只追踪剧情中有持续作用的人物', 提示: '关闭后只更新已追踪的人物；手动加到名单里的名字仍会建档。' },
  { 组: '更新', 键: '追踪当前角色', 标题: '追踪当前角色卡角色', 说明: '仅群聊时角色卡名才是角色', 提示: '角色写在世界书里时保持关闭。' },
];
const 决策开关项: 开关项[] = [
  { 组: '决策', 键: '前置路由', 标题: '前置语义路由', 说明: '识别隐式时间跳跃、新重要角色、新承诺与死亡信号，补强跨度并附简短前置提示' },
  { 组: '决策', 键: '生理门控', 标题: '生理副接口门控', 说明: '全员已初始化且正文无性行为/生理转折时跳过生理副接口请求，节省额度' },
  { 组: '决策', 键: '防全知质检', 标题: '后置防全知质检', 说明: '落盘前逐字段审查已有活跃 NPC 变更：幕后角色防越界知情，在场/提及角色防读心与隔室泄密' },
];
const 更新底开关: 开关项[] = [
  { 组: '更新', 键: '联动烟火保密', 标题: '联动烟火保密事件', 说明: '仅把与已追踪 NPC 姓名或所属组织相关的烟火保密进展发给幕后模型，供当事人物更新「暗线账本」', 提示: '未安装烟火或无相关保密事件时自动跳过；无关 NPC 严格不可见，且不注入主 AI。' },
  { 组: '更新', 键: '预填充', 标题: '预填充（prefill）', 说明: '追加 assistant 消息，引导直接从 JSON 输出', 提示: '报错时先关掉它。' },
];
const 更新底数字项: 数字项[] = [
  { id: 'bf-update-retry', 标签: '失败重试次数', 组: '更新', 键: '重试次数', min: 0, max: 10 },
  { id: 'bf-auto-sleep', 标签: '沉寂休眠楼层', 组: '更新', 键: '自动休眠楼层', min: 0, max: 400 },
  { id: 'bf-auto-sleep-days', 标签: '最少剧情天数', 组: '更新', 键: '自动休眠天数', min: 0, max: 365 },
];
const 副直连选项 = [{ 标签: '酒馆转发', 值: false }, { 标签: '直连', 值: true }] as const;
const 锚点选项 = ['最前', '主提示词之后', '任务之前', '任务之后', '最后'];
const 角色选项 = ['system', 'user', 'assistant'] as const;
const 标签模式选项 = ['排除', '只读'] as const;
const 发送顺序说明 = '① 最前        你的段\n② system      身份句 + 全部更新规则（内置，含生理段：开关开时才有）\n③ 主提示词之后  你的段\n④ system      【最新用户输入·仅供场景判断】（有玩家输入时才有）\n⑤ 任务之前     你的段\n⑥ user        任务正文 ← 最长的那个内置段（正文 / 世界书 / 状态卡 / 台账 / 生理说明 / 恋爱说明 / 仅更新已追踪）\n⑦ 任务之后     你的段（以前破限的位置）\n⑧ 最后        你的段\n（末条若是 assistant 且预填充关着，会自动补一句收尾 user）';

const 章节表 = computed(() => [
  { key: 'bf-set-api', 编号: '01', 标题: '接口与模型', 摘要: () => settings.value.接口?.模型 || '未填模型' },
  { key: 'bf-set-update', 编号: '02', 标题: '幕后更新', 摘要: () => `${settings.value.更新?.自动更新 ? '自动' : '手动'} · 每 ${settings.value.更新?.更新频率 ?? 1} 层 · 读 ${settings.value.更新?.读取最近回复数 ?? 3} 条` },
  { key: 'bf-set-worldbook', 编号: '03', 标题: '世界书', 摘要: () => settings.value.更新?.世界书写入 || '关闭' },
  { key: 'bf-set-prompt', 编号: '04', 标题: '提示词', 摘要: () => `${settings.value.提示词?.自定义段?.length ?? 0} 段自定义` },
  { key: 'bf-set-tags', 编号: '05', 标题: '标签过滤', 摘要: () => settings.value.标签?.模式 || '排除' },
  { key: 'bf-set-backup', 编号: '06', 标题: '数据备份', 摘要: () => 'JSON' },
]);

const 根节点 = ref<HTMLElement | null>(null);
const 当前章节 = ref('bf-set-api');
let 目录监听: (() => void) | null = null;
const 界面文档 = (): Document | null => 根节点.value?.ownerDocument ?? null;
const 清诊断 = () => { const w = (界面文档()?.defaultView ?? null) as any; if (w) delete w.__bfNavDiag; };
const 诊断 = (阶段: string, 附加?: Record<string, unknown>) => {
  if (settings.value.调试?.暴露状态 !== true) return;
  const w = (界面文档()?.defaultView ?? null) as any;
  if (w) w.__bfNavDiag = { ...(w.__bfNavDiag || {}), [阶段]: { at: Date.now(), ...附加 } };
};
function 跳到章节(id: string) {
  const 文档 = 界面文档(), 目标 = 文档?.getElementById(id);
  if (!文档 || !目标) { 诊断('跳到章节', { 结果: 文档 ? '找不到节点' : '没有 UI 文档', id }); return; }
  const 折叠 = 目标.closest('details');
  if (折叠) 折叠.open = true;
  当前章节.value = id;
  目标.scrollIntoView({ behavior: 'smooth', block: 'start' });
  诊断('跳到章节', { id, 文档: 文档 === (window as any).document ? '脚本 iframe 文档' : 'UI 文档' });
}
function 同步当前章节() {
  const 文档 = 界面文档(), 容器 = 文档?.querySelector('.bf-page-settings .bf-settings') as HTMLElement | null;
  if (!文档 || !容器) return;
  if (容器.scrollTop + 容器.clientHeight >= 容器.scrollHeight - 16) {
    当前章节.value = 章节表.value[章节表.value.length - 1].key;
    诊断('同步当前章节', { 命中: 当前章节.value, scrollTop: Math.round(容器.scrollTop), 触底: true });
    return;
  }
  const 基准 = 容器.getBoundingClientRect().top + 80;
  let 命中 = 章节表.value[0].key;
  for (const 节 of 章节表.value) { const 元素 = 文档.getElementById(节.key); if (元素 && 元素.getBoundingClientRect().top <= 基准) 命中 = 节.key; }
  当前章节.value = 命中;
  诊断('同步当前章节', { 命中, scrollTop: Math.round(容器.scrollTop), 基准: Math.round(基准) });
}
const 摘目录监听 = () => { 目录监听?.(); 目录监听 = null; };
function 挂目录监听() {
  摘目录监听();
  const 文档 = 界面文档();
  if (!文档) return;
  const onClick = (事件: Event) => {
    const 目标 = 事件.target as HTMLElement | null;
    if (!目标 || typeof 目标.closest !== 'function' || !目标.closest('.bf-page-settings')) return;
    const id = (目标.closest('.bf-set-link') as HTMLElement | null)?.dataset.节;
    if (id) 跳到章节(id);
  };
  const onScroll = (事件: Event) => {
    const 目标 = 事件.target as HTMLElement | null;
    if (目标 && typeof 目标.classList?.contains === 'function' && 目标.classList.contains('bf-settings') && 目标.closest('.bf-page-settings')) 同步当前章节();
  };
  文档.addEventListener('click', onClick, true);
  文档.addEventListener('scroll', onScroll, true);
  目录监听 = () => { 文档.removeEventListener('click', onClick, true); 文档.removeEventListener('scroll', onScroll, true); };
  诊断('已挂载', { 文档: 文档 === (window as any).document ? '脚本 iframe 文档' : 'UI 文档', 根节点: !!根节点.value });
}

watch(根节点, 元素 => (元素 ? 挂目录监听() : 摘目录监听()), { immediate: true });
onUnmounted(() => { 摘目录监听(); 清诊断(); });
watch(() => settings.value.调试?.暴露状态, 开 => { if (!开) 清诊断(); });
const 添加自定义段 = () => settings.value.提示词.自定义段.push({ 锚点: '任务之后', role: 'system', content: '', 启用: true });
const 删除自定义段 = (index: number) => settings.value.提示词.自定义段.splice(index, 1);
const 确认清空生理数据 = () => { if (window.confirm('清空所有 NPC 的生理数据？好感/恋爱等其它字段不受影响，清掉的数据不可恢复。')) 清空生理数据(); };
</script>
