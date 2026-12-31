// @ts-nocheck
import React, { useRef, useState } from "react";
import { Button, Image, RichText, Text, Video, View } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { resolveApiAssetUrl } from "../../config";
import "./index.scss";

export default function TrainingLibraryPage() {
  const id = useRouter().params?.id || "";
  const [course, setCourse] = useState(null);
  const [assets, setAssets] = useState({});
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  async function load() {
    const request = ++requestRef.current;
    setCourse(null);
    setAssets({});
    setError("");
    try {
      if (!id) throw new Error("缺少课程信息，请返回教师学院重新选择课程");
      const courses = await teacherRequest("/teacher/training/library", {
        timeout: 15000,
      });
      if (request !== requestRef.current) return;
      const selected = courses.find((item) => item.id === id);
      if (!selected) throw new Error("课程资料不存在或已停用");
      if (selected.formalLocked)
        throw new Error(
          selected.lockedReason ||
            (selected.formalCourseId
              ? "请先完成上一门必修课程"
              : "课程未包含在当前培训计划中"),
        );
      setCourse(selected);
      const ids = [
        ...new Set(
          selected.chapters.flatMap((chapter) =>
            chapter.media.map((media) => media.fileAssetId),
          ),
        ),
      ];
      const pairs = await Promise.all(
        ids.map(async (assetId) => {
          const access = await teacherRequest(
            `/files/training/${assetId}/access`,
          );
          return [assetId, resolveApiAssetUrl(access.url)];
        }),
      );
      if (request === requestRef.current) setAssets(Object.fromEntries(pairs));
    } catch (cause) {
      if (request !== requestRef.current) return;
      setError(cause instanceof Error ? cause.message : "课程资料加载失败");
    }
  }

  useDidShow(() => void load());

  if (!course)
    return (
      <View className="library-page">
        <Text className={error ? "library-error" : "library-loading"}>
          {error || "正在加载课程资料…"}
        </Text>
        {error ? <Button onClick={load}>重新加载课程资料</Button> : null}
      </View>
    );
  return (
    <View className="library-page">
      {error ? (
        <View className="library-error">
          <Text>{error}</Text>
          <Button onClick={load}>重试</Button>
        </View>
      ) : null}
      <View className="library-header">
        <Text className="library-header__eyebrow">资料库 · 自由查阅</Text>
        <Text className="library-header__title">{course.name}</Text>
        <Text className="library-header__summary">{course.summary}</Text>
      </View>
      <View className="library-notice">
        <Text>
          本页查阅不记录正式培训进度；如课程属于当前培训计划，请从“当前计划”进入。
        </Text>
      </View>
      {course.chapters.map((chapter, index) => (
        <View className="library-chapter" key={chapter.id}>
          <Text className="library-chapter__title">
            {index + 1}. {chapter.title}
          </Text>
          <RichText className="library-richtext" nodes={chapter.contentHtml} />
          {chapter.media.map((media) =>
            media.type === "image" ? (
              <View className="library-media" key={media.id}>
                <Image
                  className="library-image"
                  src={assets[media.fileAssetId]}
                  mode="widthFix"
                  showMenuByLongpress={false}
                />
                <Text>{media.caption || "课程图片"}</Text>
              </View>
            ) : (
              <View className="library-media" key={media.id}>
                <Video
                  className="library-video"
                  src={assets[media.fileAssetId]}
                  controls
                  showCastingButton={false}
                />
                <Text>{media.caption || "课程视频"}</Text>
              </View>
            ),
          )}
        </View>
      ))}
    </View>
  );
}
