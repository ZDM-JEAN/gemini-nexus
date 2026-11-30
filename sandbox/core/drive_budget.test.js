import { describe, expect, it } from 'vitest';
import { driveInputAllowance, planDriveFiles } from './drive_budget.js';

describe('Drive request budget', () => {
    it('keeps the full texts of two files larger than the old per-file cap', () => {
        const files = [
            { name: 'A', driveText: '文'.repeat(4105) },
            { name: 'B', driveText: '本'.repeat(7885) },
        ];
        const allowance = driveInputAllowance('deepseek', 'deepseek-flash', {});
        expect(allowance.known).toBe(true);
        expect(
            planDriveFiles(files, { allowance, prompt: '总结' }).map((file) => file.excerpt)
        ).toEqual(files.map((file) => file.driveText));
    });

    it('accounts for history, preserves file order and keeps emoji whole', () => {
        const input = [
            { name: 'A', driveText: '🌱'.repeat(20) },
            { name: 'B', driveText: 'short' },
        ];
        const history = [{ text: 'Earlier question' }];
        const allowance = {
            bytes: 66 + 1 + Buffer.byteLength(JSON.stringify(history[0])) + 5 + 11,
        };
        const files = planDriveFiles(input, { allowance, history, prompt: 'Q' });
        expect(files.map((file) => file.excerpt)).toEqual(['🌱🌱', 'short']);
    });

    it('uses the conservative allowance for a custom endpoint even with the same model name', () => {
        expect(
            driveInputAllowance('deepseek', 'deepseek-flash', {
                dedicatedApiProviders: { deepseek: { baseUrl: 'https://proxy.example' } },
            }).known
        ).toBe(false);
    });
});
