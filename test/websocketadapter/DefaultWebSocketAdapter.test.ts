// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import * as sinon from 'sinon';

import NoOpLogger from '../../src/logger/NoOpLogger';
import DefaultWebSocketAdapter from '../../src/websocketadapter/DefaultWebSocketAdapter';
import WebSocketReadyState from '../../src/websocketadapter/WebSocketReadyState';
import DOMMockBehavior from '../dommock/DOMMockBehavior';
import DOMMockBuilder from '../dommock/DOMMockBuilder';
import { createFakeTimers, tick } from '../utils/fakeTimerHelper';

describe('DefaultWebSocketAdapter', () => {
  let expect: Chai.ExpectStatic;
  let domMockBuilder: DOMMockBuilder | null = null;
  let clock: sinon.SinonFakeTimers;
  const socket: DefaultWebSocketAdapter = new DefaultWebSocketAdapter(new NoOpLogger());
  const testMessage = 'ᚻᛖ ᚳᚹᚫᚦ ᚦᚫᛏ ᚻᛖ ᛒᚢᛞᛖ ᚩᚾ ᚦᚫᛗ ᛚᚪᚾᛞᛖ ᚾᚩᚱᚦᚹᛖᚪᚱᛞᚢᛗ ᚹᛁᚦ ᚦᚪ ᚹᛖᛥᚫ';

  before(() => {
    expect = chai.expect;
  });

  beforeEach(() => {
    clock = createFakeTimers();
  });

  afterEach(() => {
    if (clock) clock.restore();
    if (domMockBuilder) {
      domMockBuilder.cleanup();
      domMockBuilder = null;
    }
  });

  it('can be created', async () => {
    const asyncWaitMs = 10;
    const behavior = new DOMMockBehavior();
    behavior.asyncWaitMs = asyncWaitMs;
    domMockBuilder = new DOMMockBuilder(behavior);
    socket.create('http://example.com', ['testProtocol']);
    expect(socket.readyState()).to.equal(WebSocketReadyState.Connecting);

    await tick(clock, asyncWaitMs + 10);
    expect(socket.readyState()).to.equal(WebSocketReadyState.Open);
  });

  it('can send a Uint8Array message', () => {
    domMockBuilder = new DOMMockBuilder();
    const spy = sinon.spy(WebSocket.prototype, 'send');
    socket.create('http://example.com', ['testProtocol']);
    const uint8ArrayMessage = new TextEncoder().encode(testMessage);
    socket.send(uint8ArrayMessage);
    expect(spy.calledWithExactly(uint8ArrayMessage.buffer)).to.be.true;
  });

  it('can send a string message', () => {
    domMockBuilder = new DOMMockBuilder();
    const spy = sinon.spy(WebSocket.prototype, 'send');
    socket.create('http://example.com', ['testProtocol']);
    socket.send(testMessage);
    expect(spy.calledWithExactly(testMessage)).to.be.true;
  });

  it('can send a string message', () => {
    domMockBuilder = new DOMMockBuilder();
    const spy = sinon.spy(WebSocket.prototype, 'send');
    socket.create('http://example.com', ['testProtocol']);
    socket.send('test');
    expect(spy.called).to.be.true;
  });

  it('fails to send a message', () => {
    const behavior = new DOMMockBehavior();
    behavior.webSocketSendSucceeds = false;
    domMockBuilder = new DOMMockBuilder(behavior);
    socket.create('http://example.com', ['testProtocol']);
    expect(socket.send(new Uint8Array(8))).to.be.false;
  });

  it('can call addEventListener on the websocket', () => {
    domMockBuilder = new DOMMockBuilder();
    const spy = sinon.spy(WebSocket.prototype, 'addEventListener');
    socket.create('http://example.com', ['testProtocol']);
    const handler = (_testEvent: Event): void => {};
    socket.addEventListener('testHandler', handler);
    expect(spy.calledWith('testHandler', handler)).to.be.true;
  });

  it('removes an event listener from the websocket', async () => {
    let callCount = 0;
    domMockBuilder = new DOMMockBuilder();
    socket.create('http://example.com', ['testProtocol']);
    const handler = (): void => {
      callCount += 1;
    };
    socket.addEventListener('close', handler);
    socket.close();
    await tick(clock, 10);
    socket.removeEventListener('close', handler);
    socket.close();
    expect(callCount).to.equal(1);
  });

  it('will call close on the websocket', async () => {
    domMockBuilder = new DOMMockBuilder();
    const spy = sinon.spy(WebSocket.prototype, 'close');
    socket.create('http://example.com', ['testProtocol']);
    socket.close();
    expect(socket.readyState()).to.equal(WebSocketReadyState.Closing);
    expect(spy.called).to.be.true;

    let closeCalled = false;
    socket.addEventListener('close', () => {
      closeCalled = true;
    });
    await tick(clock, 10);
    expect(closeCalled).to.be.true;
    expect(socket.readyState()).to.equal(WebSocketReadyState.Closed);
  });

  it('returns the ready state when the global WebSocket is undefined', async () => {
    const originalWebSocket = global.WebSocket;
    const asyncWaitMs = 10;
    const behavior = new DOMMockBehavior();
    behavior.asyncWaitMs = asyncWaitMs;
    domMockBuilder = new DOMMockBuilder(behavior);
    socket.create('http://example.com', ['testProtocol']);

    global.WebSocket = undefined;
    try {
      expect(socket.readyState()).to.equal(WebSocketReadyState.Connecting);
      await tick(clock, asyncWaitMs + 10);
      expect(socket.readyState()).to.equal(WebSocketReadyState.Open);

      socket.close();
      expect(socket.readyState()).to.equal(WebSocketReadyState.Closing);
      await tick(clock, asyncWaitMs + 10);
      expect(socket.readyState()).to.equal(WebSocketReadyState.Closed);
    } finally {
      global.WebSocket = originalWebSocket;
    }
  });
});
