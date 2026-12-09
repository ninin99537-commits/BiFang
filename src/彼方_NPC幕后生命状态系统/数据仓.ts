// 彼方 · 数据仓：当前状态的响应式 pinia 容器
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { emptyData, loadData } from './快照';
import type { 快照宿主 } from './快照';

const useStateStore = defineStore('bifang-state', () => {
    const data = ref(emptyData());
    function reload(host: 快照宿主) {
        data.value = loadData(host);
    }
    return { data, reload };
});

export { useStateStore };
