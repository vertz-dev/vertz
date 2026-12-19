import { describe, expect, it } from 'vitest';
import { d } from '../../d';
import { computeDiff } from '../differ';
import { indexName, reconcileWithDatabase } from '../live-baseline';
import { createSnapshot, type SchemaSnapshot } from '../snapshot';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

/** A live snapshot as introspection returns it: snake_case names, named indexes. */
function live(snapshot: SchemaSnapshot): SchemaSnapshot {
  return snapshot;
}

describe('Feature: reconcileWithDatabase', () => {
  describe('Given indexName', () => {
    it('then uses the explicit name, else idx_<table>_<columns> in snake_case', () => {
      expect(indexName('taskItems', { columns: ['dueAt', 'ownerId'] })).toBe(
        'idx_task_items_due_at_owner_id',
      );
      expect(indexName('tasks', { columns: ['title'], name: 'by_title' })).toBe('by_title');
    });
  });

  describe('Given a table the sync created that no migration has yet', () => {
    const projects = d.table('projects', { id: d.uuid().primary() });
    const current = createSnapshot([
      d.model(projects),
      d.model(
        d.table(
          'taskItems',
          {
            id: d.uuid().primary(),
            title: d.text(),
            projectId: d.uuid().nullable(),
            notes: d.text().nullable(),
          },
          { indexes: [d.index('title'), d.index('notes')] },
        ),
        { project: d.ref.one(() => projects, 'projectId') },
      ),
    ]);
    // The database has the table with id, title and project_id, and only the title index.
    const database = live(
      createSnapshot([
        d.table('projects', { id: d.uuid().primary() }),
        d.table(
          'task_items',
          { id: d.uuid().primary(), title: d.text(), project_id: d.uuid().nullable() },
          { indexes: [d.index('title', { name: 'idx_task_items_title' })] },
        ),
      ]),
    );

    it('then the baseline has only what the database has, so the diff adds the rest', () => {
      const baseline = reconcileWithDatabase(EMPTY, current, database, 'sqlite');

      const table = baseline.tables.taskItems;
      expect(Object.keys(table?.columns ?? {})).toEqual(['id', 'title', 'projectId']);
      expect(table?.indexes.map((index) => index.columns)).toEqual([['title']]);
      expect(table?.foreignKeys.map((fk) => fk.column)).toEqual(['projectId']);
      expect(
        computeDiff(baseline, current)
          .changes.map((c) => c.type)
          .sort(),
      ).toEqual(['column_added', 'index_added']);
    });
  });

  describe('Given indexes changed since the previous migration', () => {
    function tasks(indexes: string[]) {
      return createSnapshot([
        d.table(
          'tasks',
          { id: d.uuid().primary(), title: d.text(), done: d.boolean(), rank: d.integer() },
          { indexes: indexes.map((column) => d.index(column)) },
        ),
      ]);
    }
    function database(indexes: string[]) {
      return live(
        createSnapshot([
          d.table(
            'tasks',
            { id: d.uuid().primary(), title: d.text(), done: d.boolean(), rank: d.integer() },
            { indexes: indexes.map((column) => d.index(column, { name: `idx_tasks_${column}` })) },
          ),
        ]),
      );
    }

    it('then only index changes the database still lacks remain', () => {
      // previous: title, done. Schema now: title, rank. The sync already created rank;
      // done was removed from the schema and is still in the database.
      const baseline = reconcileWithDatabase(
        tasks(['title', 'done']),
        tasks(['title', 'rank']),
        database(['title', 'done', 'rank']),
        'postgres',
      );

      const changes = computeDiff(baseline, tasks(['title', 'rank'])).changes;
      expect(changes.map((c) => c.type)).toEqual(['index_removed']);
    });

    it('then an index removed from the schema and already gone from the database is dropped from the baseline', () => {
      const baseline = reconcileWithDatabase(
        tasks(['title', 'done']),
        tasks(['title']),
        database(['title']),
        'postgres',
      );

      expect(computeDiff(baseline, tasks(['title'])).changes).toEqual([]);
    });
  });

  describe('Given tables and enums removed from the schema', () => {
    const previous = createSnapshot([
      d.table('tasks', { id: d.uuid().primary(), status: d.enum('status', ['open', 'done']) }),
      d.table('notes', { id: d.uuid().primary(), kind: d.enum('kind', ['a', 'b']) }),
    ]);
    const current = createSnapshot([d.table('tasks', { id: d.uuid().primary() })]);

    it('then those already gone from the database leave the baseline', () => {
      const database = live(createSnapshot([d.table('tasks', { id: d.uuid().primary() })]));

      const baseline = reconcileWithDatabase(previous, current, database, 'postgres');

      expect(Object.keys(baseline.tables)).toEqual(['tasks']);
      expect(baseline.enums).toEqual({});
      expect(computeDiff(baseline, current).changes).toEqual([]);
    });

    it('then those still in the database stay, so the migration drops them', () => {
      const database = live({ ...previous, tables: { ...previous.tables } });

      const baseline = reconcileWithDatabase(previous, current, database, 'postgres');

      expect(Object.keys(baseline.tables).sort()).toEqual(['notes', 'tasks']);
      expect(Object.keys(baseline.enums).sort()).toEqual(['kind', 'status']);
    });
  });

  describe('Given a value the sync added to a Postgres enum', () => {
    it('then the baseline has it and the diff adds nothing', () => {
      const v1 = createSnapshot([
        d.table('tasks', { id: d.uuid().primary(), status: d.enum('status', ['open', 'done']) }),
      ]);
      const v2 = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          status: d.enum('status', ['open', 'doing', 'done']),
        }),
      ]);

      const baseline = reconcileWithDatabase(v1, v2, live(v2), 'postgres');

      expect(baseline.enums.status).toEqual(['open', 'doing', 'done']);
      expect(computeDiff(baseline, v2).changes).toEqual([]);
    });
  });
});
