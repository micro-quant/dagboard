// The order and depth of the dagboard's nodes, which the read-only graph's layout puts in columns.
import type {
  Edge as DagboardEdge,
  NodeType as DagboardNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';

/**
 * This function is intended to take a list of nodes sorted via a DFS traversal and sort them further such that the
 * nodes are sorted in a reverse-order with the longest path at the top of the list and the shortest path at the bottom.
 *  */
export function sortNodes(
  nodes: { nodeId: number; depth: number }[],
  edges: DagboardEdge[]
): { nodeId: number; depth: number }[] {
  const sortedNodes = new Set<{ nodeId: number; depth: number }>();

  const adjacencyList: Record<number, number[]> = {};

  // Build the adjacency list from edges
  edges.forEach((edge) => {
    if (!adjacencyList[edge.targetNodeId]) {
      adjacencyList[edge.targetNodeId] = [];
    }
    adjacencyList[edge.targetNodeId]!.push(edge.sourceNodeId);
  });

  const visited = new Set<number>();

  let maxDepth = -1;
  const nodesByDepth = nodes.reduce(
    (m: Record<number, { nodeId: number; depth: number }[]>, node) => {
      m[node.depth] = m[node.depth] || [];
      m[node.depth]!.push(node);
      maxDepth = Math.max(maxDepth, node.depth);
      return m;
    },
    {}
  );
  while (maxDepth >= 0) {
    nodesByDepth[maxDepth]!.forEach((node) => {
      if (!visited.has(node.nodeId)) {
        visited.add(node.nodeId);
        sortedNodes.add(node);
      }
      const parents = adjacencyList[node.nodeId] || [];
      parents.forEach((parent) => {
        if (!visited.has(parent)) {
          visited.add(parent);
          sortedNodes.add(nodes.find((n) => n.nodeId === parent)!);
        }
      });
    });
    maxDepth--;
  }

  return [...sortedNodes];
}

export function dfsTraversal(
  nodesById: Record<number, DagboardNode>,
  edges: DagboardEdge[]
): { nodeId: number; depth: number }[] {
  const adjacencyList: Record<number, number[]> = {};
  const isTargetNode = new Set<number>();

  // Build the adjacency list from edges
  edges.forEach((edge) => {
    if (!adjacencyList[edge.sourceNodeId]) {
      adjacencyList[edge.sourceNodeId] = [];
    }
    adjacencyList[edge.sourceNodeId]!.push(edge.targetNodeId);
    isTargetNode.add(edge.targetNodeId);
  });

  const visited = new Set<number>();
  const onPath = new Set<number>();
  const preOrder: number[] = [];
  const postOrder: number[] = [];
  // The edges that don't close a cycle, which the depths are computed from
  const acyclicAdjacencyList: Record<number, number[]> = {};

  function dfs(nodeId: number) {
    visited.add(nodeId);
    onPath.add(nodeId);
    preOrder.push(nodeId);
    acyclicAdjacencyList[nodeId] = [];

    const neighbors = adjacencyList[nodeId] || [];
    for (const neighbor of neighbors) {
      // An edge back to a node on the current path closes a cycle
      if (onPath.has(neighbor)) {
        continue;
      }
      acyclicAdjacencyList[nodeId]!.push(neighbor);
      if (!visited.has(neighbor)) {
        dfs(neighbor);
      }
    }

    onPath.delete(nodeId);
    postOrder.push(nodeId);
  }

  // Start DFS from all root nodes
  for (const nodeIdStr in nodesById) {
    const nodeId = Number(nodeIdStr);
    if (!isTargetNode.has(nodeId)) {
      dfs(nodeId);
    }
  }
  // Then from the nodes no root leads to: those in a cycle, or downstream of one
  for (const nodeIdStr in nodesById) {
    const nodeId = Number(nodeIdStr);
    if (!visited.has(nodeId)) {
      dfs(nodeId);
    }
  }

  // A node's depth is the longest path to it, along the edges that don't close a cycle. Reverse
  // post-order puts every node after the nodes those edges lead to it from.
  const depthByNodeId: Record<number, number> = {};
  preOrder.forEach((nodeId) => {
    depthByNodeId[nodeId] = 0;
  });
  postOrder.reverse().forEach((nodeId) => {
    acyclicAdjacencyList[nodeId]!.forEach((neighbor) => {
      depthByNodeId[neighbor] = Math.max(
        depthByNodeId[neighbor]!,
        depthByNodeId[nodeId]! + 1
      );
    });
  });

  return preOrder.map((nodeId) => ({ nodeId, depth: depthByNodeId[nodeId]! }));
}
