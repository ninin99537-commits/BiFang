// 彼方 · 后台任务状态与独立中断登记表
import { defineStore } from 'pinia';
import { ref } from 'vue';

const useUpdatingStore = defineStore('bifang-updating', () => {
    const active = ref(false);
    const message = ref('');
    const tasks = new Map<string, AbortController>();
    const refresh = () => {
        active.value = tasks.size > 0;
        message.value = active.value ? [...tasks.keys()].join(' + ') : '';
    };
    const start = (text: string, taskName?: string) => {
        const name = taskName || text || '幕后';
        const controller = new AbortController();
        tasks.get(name)?.abort();
        tasks.set(name, controller);
        refresh();
        return controller.signal;
    };
    const cancel = (taskName?: string) => {
        if (taskName) tasks.get(taskName)?.abort();
        else tasks.forEach(c => c.abort());
    };
    const stop = (taskName?: string) => {
        if (taskName) tasks.delete(taskName);
        else tasks.clear();
        refresh();
    };
    const isActive = (taskName?: string) => (taskName ? tasks.has(taskName) : tasks.size > 0);
    return { active, message, start, cancel, stop, isActive, tasks };
});

export { useUpdatingStore };
