import dns from 'dns';
import { Agent, AgentOptions } from 'https';

/**
 * An agent that resolves host names with `dns.resolve`, which uses the servers `dns.setServers`
 * sets. Node's default `dns.lookup` ignores them.
 */
class DNSResolveAgent extends Agent {
  constructor(options: AgentOptions = {}) {
    super({
      ...options,
      lookup(
        hostname: string,
        lookupOptions: dns.LookupOptions,
        callback: (
          err: NodeJS.ErrnoException | null,
          address: string | dns.LookupAddress[],
          family?: number
        ) => void
      ) {
        // `dns.resolve` returns IPv4 (A record) addresses only.
        dns.resolve(hostname, (err, addresses = []) => {
          // Node 20+ connects with `autoSelectFamily` by default, which asks for every address with `all: true`.
          if (lookupOptions.all) {
            callback(
              err,
              addresses.map((address) => ({ address, family: 4 }))
            );
          } else {
            callback(err, addresses[0], 4);
          }
        });
      },
    });
  }
}

const getDNSResolveAgent = () => new DNSResolveAgent();

export default getDNSResolveAgent;
