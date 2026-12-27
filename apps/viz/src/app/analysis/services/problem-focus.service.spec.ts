import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { GraphNode } from '../../graph/model/graph-node';
import { CameraService } from '../../scene/services/camera.service';
import { CodeService } from '../../workspace/services/code.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { ProblemFocusService } from './problem-focus.service';
import { ViewsService } from '../../views/services/views.service';

describe('a finding clicked on a drawing', () => {
  it('opens the code of its node, and shows the usages of what has some', () => {
    const nodes = new Map(
      (['function', 'module'] as const).map((kind) => {
        const node = new GraphNode(kind);
        node.write('kind', kind);
        return [kind as string, node] as const;
      }),
    );
    const code = { open: vi.fn() };
    const views = { select: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: GraphService, useValue: { findNode: (id: string) => nodes.get(id) } },
        { provide: PhysicsService, useValue: { drawing: () => 'architecture' } },
        { provide: CameraService, useValue: {} },
        { provide: CodeService, useValue: code },
        { provide: ViewsService, useValue: views },
      ],
    });
    const focus = TestBed.inject(ProblemFocusService);

    focus.focus({ kind: 'node', id: 'function' });
    focus.focus({ kind: 'node', id: 'module' });

    expect(code.open.mock.calls).toEqual([['function'], ['module']]);
    expect(views.select.mock.calls).toEqual([['function']]);
  });
});
