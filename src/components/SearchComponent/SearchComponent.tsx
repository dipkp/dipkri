import React from "react";
import {
  debounce,
  getYouTubeResults,
  getStreamPathResults,
  pickSingleLargeFile,
} from "../../utils/utils";
import { Loader, Select } from "@mantine/core";
import {
  YouTubeSearchResult,
  StreamPathSearchResult,
} from "../SearchResult/SearchResult";
import { MetadataContext } from "../../MetadataContext";
import { withStreamKey } from "../../utils/streamAuth";
import { IconBrandYoutubeFilled, IconMovie } from "@tabler/icons-react";

interface SearchComponentProps {
  setMedia: (value: string) => void;
  playlistAdd: (value: string) => void;
  type?: "youtube" | "media" | "stream";
  setShowMultiSelect: (show: boolean) => void;
  setFileSelection: (multi: []) => void;
  disabled?: boolean;
}

export class SearchComponent extends React.Component<SearchComponentProps> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  state = {
    results: [] as SearchResult[],
    loading: false,
    lastResultTimestamp: Date.now(),
    inputMedia: undefined,
  };

  private searchGen = 0;

  doSearch = async (value?: string) => {
    const gen = ++this.searchGen;
    this.setState({ inputMedia: value || "", loading: true });
    const query = value || "";
    let results: SearchResult[] = [];
    try {
      if (this.props.type === "youtube") {
        results = await getYouTubeResults(query);
      } else if (this.props.type === "stream" && this.context.streamPath) {
        results = await getStreamPathResults(this.context.streamPath, query);
      }
    } catch (e) {
      console.warn("SearchComponent doSearch failed:", e);
    }
    if (gen === this.searchGen) {
      this.setState({
        loading: false,
        results,
      });
    }
  };

  private debouncedSearch = debounce(this.doSearch, 500);

  onSelectItem = async (result: SearchResult) => {
    const magnet = result.magnet?.trim();
    if (!magnet) return;
    this.props.setShowMultiSelect(true);
    const basePath = this.context.streamPath || "";
    try {
      const dataUrl = await withStreamKey(
        basePath + "/data?torrent=" + encodeURIComponent(magnet),
      );
      const response = await fetch(dataUrl);
      if (!response.ok) {
        this.props.setShowMultiSelect(false);
        return;
      }
      const metadata = await response.json();
      if (!Array.isArray(metadata?.files)) {
        this.props.setShowMultiSelect(false);
        return;
      }
      const multiStreamSelection = metadata.files.map((file: any, i: number) => ({
        ...file,
        url:
          basePath +
          "/stream?torrent=" +
          encodeURIComponent(magnet) +
          "&fileIndex=" +
          i,
      }));
      const candidate = pickSingleLargeFile<{ length: number; url: string }>(
        multiStreamSelection,
      );
      if (candidate) {
        this.props.setShowMultiSelect(false);
        this.props.setMedia(candidate.url);
        return;
      }
      this.props.setFileSelection(multiStreamSelection);
    } catch (e) {
      console.warn("SearchComponent onSelectItem failed:", e);
      this.props.setShowMultiSelect(false);
    }
  };

  render() {
    let placeholder = "Search or enter magnet";
    let icon = <IconMovie />;
    if (this.props.type === "youtube") {
      placeholder = "Search YouTube";
      icon = <IconBrandYoutubeFilled />;
    }
    const renderOption = ({
      option,
    }: {
      option: { value: string; label: string };
    }) => {
      const result = this.state.results.find((r) => r.url === option.value);
      if (!result) {
        return <div>{option.label}</div>;
      }
      if (this.props.type === "youtube") {
        return (
          <YouTubeSearchResult
            key={result.url}
            {...result}
            setMedia={this.props.setMedia}
            playlistAdd={this.props.playlistAdd}
          />
        );
      }
      return (
        <StreamPathSearchResult
          key={result.url}
          onSelectItem={this.onSelectItem}
          {...result}
        />
      );
    };
    return (
      <Select
        maxDropdownHeight={400}
        searchable
        placeholder={placeholder}
        onSearchChange={this.debouncedSearch}
        onKeyDown={(e: any) => {
          if (e.key === "Enter") {
            this.onSelectItem({
              magnet: this.state.inputMedia,
              type: "magnet",
              url: "",
              name: "",
              duration: 0,
            });
          }
        }}
        value={this.state.inputMedia}
        onFocus={() => this.doSearch()}
        disabled={this.props.disabled}
        data={this.state.results.map((r) => r.url)}
        renderOption={renderOption}
        comboboxProps={{ width: 400, position: "bottom-start" }}
        filter={({ options }) => options}
      />
    );
  }
}
