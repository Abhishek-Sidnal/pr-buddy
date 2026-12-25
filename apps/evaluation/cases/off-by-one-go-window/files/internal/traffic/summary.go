package traffic

// Summary describes one day of traffic, sampled once a minute.
type Summary struct {
	Total int
	// BusiestHour is the index of the first sample of the busiest hour, or -1.
	BusiestHour int
}

// Summarize adds up one day of samples.
func Summarize(samples []int) Summary {
	total := 0
	for _, sample := range samples {
		total += sample
	}
	busiest, _ := BusiestWindow(samples, 60)
	return Summary{Total: total, BusiestHour: busiest}
}
