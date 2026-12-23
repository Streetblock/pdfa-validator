/* Copyright 2026 Streetblock
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// The viewer's 1x1 lossless gray + opacity (128, 128) fixture, generated
// and decoded with Pillow/OpenJPEG 2.5.4. Keep these tests free of PDF.js.
const grayAlphaBase64 =
  "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAABDanAyaAAAABZpaGRyAAAA" +
  "AQAAAAEAAgcHAAAAAAAPY29scgEAAAAAABEAAAAWY2RlZgACAAAAAAABAAEAAQAAAAAA" +
  "hWpwMmP/T/9RACwAAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAAAAAAAAAAAAIHAQEH" +
  "AQH/UgAMAAAAAQAABAQAAf9cAARAQP9kACUAAUNyZWF0ZWQgYnkgT3BlbkpQRUcgdmVy" +
  "c2lvbiAyLjUuNP+QAAoAAAAAABAAAf+TgID/2Q==";

// The viewer's matching 1x1 lossless RGBA controls (OpenJPEG 2.5.4).
// The straight sample has cdef type 1, the preblended sample type 2.
const rgbaBase64 =
  "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAABPanAyaAAAABZpaGRyAAAA" +
  "AQAAAAEABAcHAAAAAAAPY29scgEAAAAAABAAAAAiY2RlZgAEAAAAAAABAAEAAAACAAIA" +
  "AAADAAMAAQAAAAAAlmpwMmP/T/9RADIAAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAA" +
  "AAAAAAAAAAQHAQEHAQEHAQEHAQH/UgAMAAAAAQAABAQAAf9cAARAQP9kACUAAUNyZWF0" +
  "ZWQgYnkgT3BlbkpQRUcgdmVyc2lvbiAyLjUuNP+QAAoAAAAAABsAAf+Tz7QEAN+ACAff" +
  "gAgHgP/Z";
const premultipliedBase64 =
  "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAABPanAyaAAAABZpaGRyAAAA" +
  "AQAAAAEABAcHAAAAAAAPY29scgEAAAAAABAAAAAiY2RlZgAEAAAAAAABAAEAAAACAAIA" +
  "AAADAAMAAgAAAAAAk2pwMmP/T/9RADIAAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAA" +
  "AAAAAAAAAAQHAQEHAQEHAQEHAQH/UgAMAAAAAQAABAQAAf9cAARAQP9kACUAAUNyZWF0" +
  "ZWQgYnkgT3BlbkpQRUcgdmVyc2lvbiAyLjUuNP+QAAoAAAAAABgAAf+TgN+ACAffgAgH" +
  "gP/Z";

export { grayAlphaBase64, premultipliedBase64, rgbaBase64 };
