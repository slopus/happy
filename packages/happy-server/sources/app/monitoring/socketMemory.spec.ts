import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import type { Server } from 'socket.io';
import { monitorSocketMemory, queuedBytes, register } from './metrics2';

it('counts queued UTF-8 and binary bytes per connection and releases them on flush or close', async () => {
    const engine = new EventEmitter();
    monitorSocketMemory(engine as Server['engine']);
    const first = new EventEmitter(), second = new EventEmitter();
    engine.emit('connection', first);
    engine.emit('connection', second);
    first.emit('packetCreate', { data: '한' });
    second.emit('packetCreate', { data: Buffer.alloc(5) });
    const pending = async () => (await queuedBytes.get()).values[0].value;
    expect(await pending()).toBe(8);
    first.emit('flush');
    first.emit('close');
    expect(await pending()).toBe(5);
    second.emit('close');
    expect(await pending()).toBe(0);
    expect(await register.getSingleMetricAsString('happy_process_memory_bytes')).toContain('arrayBuffers');
});
