"""Regenerate graph.html with the classic vis.js force layout (random-looking cloud)."""
import json
from pathlib import Path

from networkx.readwrite import json_graph

import graphify.exporters.html as html_mod
from graphify.exporters.html import to_html

D = Path('/home/nazky/RPL/Intern/Trip-Angkutan/graphify-out')

# html_large's Canvas renderer kicks in above this constant; raise it so the
# original force-directed vis.js view is used for a ~5k-node graph.
html_mod.MAX_NODES_FOR_VIZ = 10000

raw = json.loads((D / 'graph.json').read_text(encoding='utf-8'))
if 'edges' not in raw and 'links' in raw:
    raw['edges'] = raw['links']
G = json_graph.node_link_graph(raw, edges='edges')

analysis = json.loads((D / '.graphify_analysis.json').read_text(encoding='utf-8'))
communities = {int(k): v for k, v in analysis['communities'].items()}
labels_raw = json.loads((D / '.graphify_labels.json').read_text(encoding='utf-8'))
labels = {int(k): v for k, v in labels_raw.items()}

written = to_html(G, communities, str(D / 'graph.html'),
                  community_labels=labels, node_limit=6000)
print(f'force-layout html written={written}: {G.number_of_nodes()} nodes, '
      f'{G.number_of_edges()} edges')
