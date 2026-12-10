import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SYSTEM_KINDS } from '../../../shared/systemMap';
import { ICON_NAMES, SystemIcon } from './SystemIcon';
import { kindInfo, KINDS } from './systemKinds';

const drawn = (kind: string | null) => {
  const { container } = render(<SystemIcon kind={kind} />);
  return container.querySelector('svg')!;
};

describe('the kinds of part', () => {
  it('every kind the brain may write has words, a colour family and its own drawing', () => {
    expect(KINDS.map((k) => k.kind)).toEqual([...SYSTEM_KINDS]);
    const seen = new Map<string, string>();
    for (const kind of SYSTEM_KINDS) {
      const info = kindInfo(kind);
      expect(info.words, kind).toBeTruthy();
      expect(info.tone, kind).not.toBe('plain');
      const shape = drawn(kind).innerHTML;
      expect(shape, kind).not.toBe('');
      expect(seen.get(shape), `${kind} draws as ${seen.get(shape)}`).toBe(
        undefined,
      );
      seen.set(shape, kind);
    }
    expect(seen.size).toBeGreaterThanOrEqual(40);
  });

  it('every drawing is used by a kind', () => {
    expect(new Set(ICON_NAMES)).toEqual(new Set(KINDS.map((k) => k.kind)));
  });

  it.each([
    ['queue', 'queue', 'queue'],
    ['Service Bus', 'queue', 'Service Bus'],
    ['servicebus-queue', 'queue', 'Service Bus queue'],
    ['service bus topic', 'topic', 'Service Bus topic'],
    ['event grid', 'topic', 'Event Grid'],
    ['Event Hub', 'event-stream', 'Event Hubs'],
    ['kafka', 'event-stream', 'Kafka'],
    ['sql', 'sql-database', 'SQL database'],
    ['Azure SQL Database', 'sql-database', 'SQL database'],
    ['postgres', 'sql-database', 'PostgreSQL'],
    ['mysql', 'sql-database', 'MySQL'],
    ['cosmosdb', 'document-database', 'Cosmos DB'],
    ['cosmos-db', 'document-database', 'Cosmos DB'],
    ['mongodb', 'document-database', 'MongoDB'],
    ['blob', 'blob-storage', 'blob storage'],
    ['storage account', 'storage', 'storage account'],
    ['s3', 'blob-storage', 'S3 bucket'],
    ['file share', 'file-share', 'file share'],
    ['table storage', 'table-storage', 'table storage'],
    ['ftp', 'ftp', 'FTP'],
    ['sftp', 'ftp', 'SFTP'],
    ['redis', 'cache', 'Redis'],
    ['app insights', 'monitoring', 'Application Insights'],
    ['log analytics', 'logging', 'Log Analytics'],
    ['apim', 'gateway', 'API Management'],
    ['front door', 'gateway', 'Front Door'],
    ['aks', 'kubernetes', 'Kubernetes'],
    ['acr', 'container-registry', 'container registry'],
    ['logic app', 'workflow', 'Logic App'],
    ['data factory', 'data-pipeline', 'Data Factory'],
    ['synapse', 'data-warehouse', 'Synapse'],
    ['azure functions', 'function', 'function'],
    ['function app', 'function', 'function'],
    ['static web app', 'website', 'static web app'],
    ['vm', 'virtual-machine', 'virtual machine'],
    ['entra id', 'identity', 'Entra ID'],
    ['openai', 'ai', 'OpenAI'],
    ['ai search', 'search', 'AI Search'],
    ['app configuration', 'configuration', 'App Configuration'],
    ['sendgrid', 'email', 'SendGrid'],
    ['iot hub', 'device', 'IoT Hub'],
    ['databases', 'database', 'database'],
  ])('%s is drawn as %s and called %s', (written, kind, words) => {
    const info = kindInfo(written);
    expect(info.kind).toBe(kind);
    expect(info.words).toBe(words);
    expect(drawn(written).innerHTML).toBe(drawn(kind).innerHTML);
  });

  it('a word Shellie does not know is shown as written, with the plain drawing', () => {
    expect(kindInfo('quantum-thing')).toMatchObject({
      kind: null,
      words: 'quantum thing',
      tone: 'plain',
    });
    expect(kindInfo(null)).toMatchObject({ words: 'part', tone: 'plain' });
    expect(drawn('quantum-thing').innerHTML).toBe(drawn(null).innerHTML);
  });

  it('the drawing carries its kind family as its colour', () => {
    expect(drawn('cosmosdb').getAttribute('class')).toContain('is-data');
    expect(drawn('key-vault').getAttribute('class')).toContain('is-secret');
  });
});
