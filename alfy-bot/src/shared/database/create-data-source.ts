import { DataSource, DataSourceOptions } from 'typeorm';
import { createSerializedSqliteDataSource } from './serialized-sqlite';
import { dropBoardGroupTriggers } from './board-group-constraints.service';

/**
 * Открывает `DataSource` и синхронизирует схему вручную, вместо того чтобы
 * доверить это `synchronize: true` внутри `DataSource.initialize()`.
 * Между открытием соединения и синхронизацией снимает триггеры
 * {@link dropBoardGroupTriggers} — иначе SQLite ревалидирует их при
 * пересборке `board_groups`/`tasks` и падает с `no such table`, если тело
 * триггера в этот момент ссылается на другую из этих таблиц. Только для
 * режима запуска с синхронизацией схемы — не поддерживает
 * `synchronize: false`.
 */
async function deduplicateTimerSessions(dataSource: DataSource): Promise<void> {
  const rows: Array<{ name: string }> = await dataSource.query(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'timer_sessions'`,
  );
  if (rows.length === 0) return;

  await dataSource.query(`
    DELETE FROM timer_sessions
    WHERE id NOT IN (
      SELECT id FROM (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY userId
                 ORDER BY updatedAt DESC, rowid DESC
               ) AS rn
        FROM timer_sessions
      )
      WHERE rn = 1
    )
  `);
}

export async function initializeWithSchemaSync(
  options: DataSourceOptions,
): Promise<DataSource> {
  if (options.type !== 'sqlite') throw new Error('Expected SQLite data source');
  const dataSource = createSerializedSqliteDataSource({ ...options, synchronize: false });
  await dataSource.initialize();
  await dropBoardGroupTriggers(dataSource);
  await deduplicateTimerSessions(dataSource);
  await dataSource.synchronize();
  return dataSource;
}
