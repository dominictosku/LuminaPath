import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import { AiChatService, ChatStreamEvent } from 'src/app/shared/services/ai-chat.service';
import { createSpyObj } from 'src/app/testing/vitest-helpers';
import { AiChatComponent } from './ai-chat.component';

describe('AiChatComponent', () => {
  let fixture: ComponentFixture<AiChatComponent>;
  let component: AiChatComponent;
  let stream$: Subject<ChatStreamEvent>;

  beforeEach(async () => {
    stream$ = new Subject<ChatStreamEvent>();
    const chatService = createSpyObj<AiChatService>(['stream']);
    chatService.stream.mockReturnValue(stream$.asObservable());

    await TestBed.configureTestingModule({
      imports: [AiChatComponent],
      providers: [{ provide: AiChatService, useValue: chatService }],
    }).compileComponents();

    fixture = TestBed.createComponent(AiChatComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('transitions orbState across thinking, tool, streaming, and idle', () => {
    expect(component.orbState).toBe('idle');

    component.usePrompt('What is in my backlog?');
    expect(component.orbState).toBe('thinking');
    expect(component.orbPulseTick).toBe(1);

    stream$.next({ kind: 'tool_call', name: 'mcp__lumina__my_games', server: 'lumina' });
    expect(component.orbState).toBe('tool');
    expect(component.orbPulseTick).toBe(2);

    stream$.next({ kind: 'text', text: 'You have 4 active games.' });
    expect(component.orbState).toBe('streaming');

    stream$.next({ kind: 'done' });
    expect(component.orbState).toBe('idle');
    expect(component.isStreaming).toBe(false);
  });

  it('moves orbState to error on stream error and resets cleanly to idle', () => {
    component.usePrompt('Check releases');
    stream$.error(new Error('network'));

    expect(component.orbState).toBe('error');
    expect(component.isStreaming).toBe(false);

    component.reset();
    expect(component.orbState).toBe('idle');
    expect(component.messages).toHaveLength(0);
  });
});
