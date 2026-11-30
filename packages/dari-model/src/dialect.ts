/** 远端方言的模型枚举拼写，与模型发布契约 `typed_query::Dialect` 一致。 */
export type ModelDialect = 'Sqlite' | 'Postgres' | 'Uql';

/** 插件配置 `dari.dialect` 接受的取值，大小写不敏感。 */
export type RemoteDialect = 'sqlite' | 'postgres' | 'uql';

const spellings: Record<string, ModelDialect> = { sqlite: 'Sqlite', postgres: 'Postgres', uql: 'Uql' };

/**
 * 解析远端方言。未声明时沿用连接配置推导：配置了 PostgreSQL 连接为 PostgreSQL，否则为 SQLite。
 * 显式声明优先，但必须与连接配置一致：PostgreSQL 连接只服务 postgres 方言，postgres 方言也只服务 PostgreSQL 连接。
 */
export function resolveDialect(options: { dialect?: unknown; postgres?: boolean }): ModelDialect {
  if (options.dialect === undefined || options.dialect === null || options.dialect === '') {
    return options.postgres ? 'Postgres' : 'Sqlite';
  }
  if (typeof options.dialect !== 'string') throw new Error('dari.dialect must be one of sqlite, postgres, uql');
  const spelled = spellings[options.dialect.toLowerCase()];
  if (!spelled) throw new Error(`dari.dialect must be one of sqlite, postgres, uql: ${options.dialect}`);
  if (spelled === 'Postgres' && !options.postgres) throw new Error('The postgres dialect requires a PostgreSQL connection');
  if (options.postgres && spelled !== 'Postgres') throw new Error('The PostgreSQL connection requires the postgres dialect');
  return spelled;
}
