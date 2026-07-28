'use strict';

module.exports = class EventQueue {
    constructor() {
        this.messages = [];
    }

    enqueue(message) {
        this.messages.push(message);
    }

    pull(limit) {
        const count = Math.max(0, Number(limit) || 0);
        return this.messages.splice(0, count);
    }

    clear() {
        this.messages.length = 0;
    }

    size() {
        return this.messages.length;
    }
};
