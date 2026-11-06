import { CdkTree, CdkTreeNode, CdkTreeNodeDef, CdkTreeNodePadding, CdkTreeNodeToggle } from '@angular/cdk/tree';
import { ChangeDetectionStrategy, Component, effect, inject, untracked, viewChild } from '@angular/core';

import { badgeOf } from '../../core/files/file-badge';
import { ICON_PATHS } from '../../core/util/icon-paths';
import type { TreeNode } from '../../core/files/file-tree';
import { BrowserService } from '../../services/browser.service';
import { DocumentsService } from '../../services/documents.service';

/** The files of the project in a tree (Angular CDK: keyboard, type-ahead, accessibility): a pick opens one in the code panel. */
@Component({
  selector: 'cv-browser-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTree, CdkTreeNode, CdkTreeNodeDef, CdkTreeNodePadding, CdkTreeNodeToggle],
  styles: `
    :host {
      display: block;
      height: 100%;
      overflow: auto;
      font-size: 12px;
    }
    cdk-tree-node {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 2px 6px;
      cursor: pointer;
      white-space: nowrap;
      outline: none;
    }
    cdk-tree-node:hover {
      background: var(--hover, rgb(255 255 255 / 8%));
    }
    cdk-tree-node:focus-visible {
      box-shadow: inset 0 0 0 1px var(--accent, #4f8cff);
    }
    cdk-tree-node.current {
      background: var(--accent-soft, rgb(80 140 255 / 25%));
    }
    .chevron {
      width: 10px;
      font-size: 9px;
      text-align: center;
      transition: transform 0.1s;
    }
    cdk-tree-node[aria-expanded='true'] .chevron {
      transform: rotate(90deg);
    }
    .badge {
      min-width: 20px;
      padding: 0 2px;
      border-radius: 3px;
      font-size: 9px;
      font-weight: 600;
      text-align: center;
      color: #0d1117;
    }
    .folder {
      margin: 0 3px;
      opacity: 0.75;
    }
  `,
  template: `
    @if (files.project() === null) {
      <p class="muted">Open a graph from the catalogue to browse its files.</p>
    } @else {
      <cdk-tree [dataSource]="files.tree()" [childrenAccessor]="children" [expansionKey]="key" aria-label="Files of the project">
        <cdk-tree-node *cdkTreeNodeDef="let node" cdkTreeNodePadding [cdkTreeNodePaddingIndent]="12" [class.current]="node.path === documents.current()" [title]="node.path" (activation)="open(node)" (click)="open(node)">
          <span class="chevron"></span>
          <span class="badge" [style.background]="badge(node).color">{{ badge(node).label }}</span>
          {{ node.name }}@if (documents.isDirty(node.path)) {<b> ●</b>}
        </cdk-tree-node>
        <cdk-tree-node *cdkTreeNodeDef="let node; when: isFolder" cdkTreeNodePadding [cdkTreeNodePaddingIndent]="12" isExpandable cdkTreeNodeToggle [title]="node.path">
          <span class="chevron">▶</span>
          <svg class="folder" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="folderPath" /></svg>
          {{ node.name }}
        </cdk-tree-node>
      </cdk-tree>
    }
  `,
})
export class BrowserPanel {
  protected readonly files = inject(BrowserService);
  protected readonly documents = inject(DocumentsService);
  private readonly tree = viewChild(CdkTree<TreeNode>);
  private opened: string | null = null;

  protected readonly folderPath = ICON_PATHS.folder[0];
  protected readonly children = (node: TreeNode): TreeNode[] => node.children ?? [];
  protected readonly key = (node: TreeNode): string => node.path;
  protected readonly isFolder = (_: number, node: TreeNode): boolean => node.children !== null;
  protected readonly badge = (node: TreeNode) => badgeOf(node.path);

  constructor() {
    // a project opens with its folders unfolded
    effect(() => {
      const project = this.files.project();
      const tree = this.tree();
      const roots = this.files.tree();
      untracked(() => {
        if (!tree || roots.length === 0 || this.opened === project) return;
        this.opened = project;
        queueMicrotask(() => tree.expandAll());
      });
    });
  }

  protected open(node: TreeNode): void {
    this.documents.open({ path: node.path, view: 'code' });
  }
}
