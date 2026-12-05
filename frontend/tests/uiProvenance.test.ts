import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusHeader } from '../src/components/StatusHeader';
import { TelemetryPanel } from '../src/components/TelemetryPanel';

const textOf = (markup: string) =>
  markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('displayed signal provenance', () => {
  it('does not label a real camera as verified measurements before provenance arrives', () => {
    const text = textOf(
      renderToStaticMarkup(
        createElement(StatusHeader, {
          connection: 'connected',
          modeClass: 'unknown',
          frameSource: 'camera',
          cameraLive: true,
          onRetry: () => undefined,
          onHome: () => undefined,
        }),
      ),
    );
    expect(text).toContain('Camera on');
    expect(text).toContain('Unverified data');
    expect(text).not.toContain('Measured data');
  });
  it('identifies stopped input without calling it a demo', () => {
    const text = textOf(
      renderToStaticMarkup(
        createElement(StatusHeader, {
          connection: 'connected',
          modeClass: 'unknown',
          frameSource: 'none',
          cameraLive: false,
          onRetry: () => undefined,
          onHome: () => undefined,
        }),
      ),
    );
    expect(text).toContain('Camera off');
    expect(text).not.toContain('Demo input');
  });
  it('never treats an ONNX pipeline name as proof of live telemetry', () => {
    const markup = renderToStaticMarkup(
      createElement(TelemetryPanel, { telemetry: { mode: 'onnx' } }),
    );
    expect(textOf(markup)).toContain('unknown provenance');
    expect(textOf(markup)).not.toMatch(/\bLIVE\b/);
    expect(markup).toMatch(
      /Face detected<\/dt>.*?<span class="metric-value">—<\/span>/,
    );
  });
  it('shows declared synthetic data even when a real model pipeline is selected', () => {
    const markup = renderToStaticMarkup(
      createElement(TelemetryPanel, {
        telemetry: {
          mode: 'onnx',
          mode_class: 'synthetic',
          ear: 0.26,
          signal_status: { ear: 'synthetic' },
        },
      }),
    );
    expect(textOf(markup)).toContain('synthetic');
    expect(textOf(markup)).toContain('SYNTHETIC');
    expect(textOf(markup)).not.toMatch(/\bLIVE\b/);
    expect(markup).not.toMatch(/class="badge[^>]*><span class="badge/);
  });
});
