import React, { useState, useEffect } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { serverPath } from "../../utils/utils";
import { useFetch } from "../../utils/useFetch.hook";
import CountUp from "react-countup";
import { Table } from "@mantine/core";

const timeSeriesUrl = serverPath + `/timeSeries${window.location.search}`;
const statsUrl = serverPath + `/stats${window.location.search}`;

// Rendering:
// Anything that's a Record<string, number> should render as 2 column table
// e.g. counts, roomsizecounts, per shard stats
// vBrowserClientIDs etc. should be converted to key/value pairs
// vmManagerStats and currentRoomData should render in JSON blocks

const Debug = () => {
  let timeSeries: any[] = useFetch(timeSeriesUrl) ?? [];
  const rev = [...timeSeries].reverse();
  const [state, setState] = useState({
    current: {} as Record<string, any>,
    last: {} as Record<string, any>,
  });
  useEffect(() => {
    const controller = new AbortController();
    let last = state.current;
    const update = async () => {
      try {
        const resp = await fetch(statsUrl, { signal: controller.signal });
        if (!resp.ok) return;
        const json = await resp.json();
        const nextState = { current: json, last };
        setState(nextState);
        last = nextState.current;
      } catch {
        // Ignore offline/aborted stats fetch
      }
    };
    update();
    const id = setInterval(update, 10000);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, []);
  // Get the keys from the last/mostrecent element
  const keys = Object.keys(timeSeries.slice(-1)[0] ?? {});
  return (
    <div>
      <div
        style={{
          display: "flex",
          overflowX: "auto",
          flexWrap: "wrap",
          flexDirection: "column",
          height: "2000px",
        }}
      >
        {Object.keys(state.current).map((k) => {
          if (k === "vmManagerStats") {
            return (
              <div key={k} style={{ overflow: "auto" }}>
                <pre style={{ fontSize: 12 }}>
                  {JSON.stringify(state.current[k], null, 2)}
                </pre>
              </div>
            );
          } else if (Array.isArray(state.current[k])) {
            // One column table
            return (
              <div
                key={k}
                style={{
                  maxWidth: k === "currentRoomData" ? "400px" : undefined,
                  overflow: "auto",
                }}
              >
                <Table style={{}}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{k}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {state.current[k].map((row, idx) => {
                      return (
                        <Table.Tr key={idx}>
                          <Table.Td>
                            {k === "currentRoomData" ? (
                              <div style={{ wordBreak: "break-all" }}>
                                {JSON.stringify(row, null, 2)}
                              </div>
                            ) : (
                              row
                            )}
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </div>
            );
          } else if (typeof state.current[k] === "object" && state.current[k] !== null) {
            // Map
            return (
              <div key={k} style={{ overflow: "auto" }}>
                <Table style={{}}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th colSpan={2}>{k}</Table.Th>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Th>Key</Table.Th>
                      <Table.Th>Value</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {Object.keys(state.current[k]).map((key) => {
                      return (
                        <Table.Tr key={key}>
                          <Table.Td>{key}</Table.Td>
                          <Table.Td>
                            <CountUp
                              start={
                                state.last[k]?.[key] ?? state.current[k][key]
                              }
                              end={state.current[k][key]}
                              duration={10}
                              delay={0}
                              useEasing={false}
                            />
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </div>
            );
          }
          return null;
        })}
      </div>
      {keys
        .filter((k) => k !== "time")
        .map((key) => {
          return (
            <LineChart
              key={key}
              width={1400}
              height={400}
              data={rev}
              margin={{
                top: 5,
                left: 20,
                bottom: 5,
              }}
            >
              <CartesianGrid />
              <XAxis dataKey="time" />
              <YAxis />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey={key} stroke="#8884d8" />
            </LineChart>
          );
        })}
    </div>
  );
};

export default Debug;
