import test from 'node:test';
import assert from 'node:assert/strict';

test('playNotificationChime resumes suspended AudioContext without queueing chimes and disconnects nodes onended', async () => {
  let resumeCalls = 0;
  let createdOscillators = 0;
  let disconnectedOscs = 0;
  let disconnectedGains = 0;
  const onendedCallbacks: Array<() => void> = [];

  class FakeAudioContext {
    state: AudioContextState = 'suspended';
    currentTime = 1.0;
    destination = {};
    resume() {
      resumeCalls += 1;
      return Promise.resolve();
    }
    createOscillator() {
      createdOscillators += 1;
      const osc = {
        type: 'sine',
        frequency: { setValueAtTime: () => {} },
        onended: null as null | (() => void),
        connect: () => {},
        disconnect: () => {
          disconnectedOscs += 1;
        },
        start: () => {},
        stop: () => {
          if (osc.onended) onendedCallbacks.push(osc.onended);
        },
      };
      return osc;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
        disconnect: () => {
          disconnectedGains += 1;
        },
      };
    }
  }

  const instances: FakeAudioContext[] = [];
  class TrackingFakeAudioContext extends FakeAudioContext {
    constructor() {
      super();
      instances.push(this);
    }
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    AudioContext: TrackingFakeAudioContext,
  };

  try {
    const { playNotificationChime } = await import('./notificationSoundService');

    // While suspended: resume() is called once, ZERO oscillators queued
    playNotificationChime('default');
    assert.equal(resumeCalls, 1);
    assert.equal(createdOscillators, 0);

    // Once running: 2 notes scheduled, and onended disconnects both osc and gain
    const sharedInstance = instances[0];
    assert.ok(sharedInstance);
    sharedInstance.state = 'running';
    playNotificationChime('urgent');
    assert.equal(createdOscillators, 2);
    assert.equal(onendedCallbacks.length, 2);

    for (const cb of onendedCallbacks) cb();
    assert.equal(disconnectedOscs, 2);
    assert.equal(disconnectedGains, 2);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});
