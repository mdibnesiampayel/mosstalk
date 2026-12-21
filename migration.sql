create table if not exists reports(id text primary key,time integer not null,target text not null,reason text,evidence text,resolved integer);create index if not exists expiry on reports(time);
